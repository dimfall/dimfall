import type { EpisodeAsk } from "../import/episodes.ts";
import { importId } from "../import/ids.ts";
import {
  emptyPending,
  episodeAnswerKey,
  type Lookup,
  type PendingEvent,
  type PendingResult,
} from "../import/matched.ts";
import { SESSION_GAP_MS, UNKNOWN_RUNTIME_MIN_SECONDS } from "./playback.ts";

/**
 * Jellyfin and Emby (phase 5, ADR 0007): what a media server says about an item for
 * one user (its play count and when it was last played) turned into viewings, through the same
 * matching as the file imports. Pure: the adapter fetches, this decides.
 */

/** A film or episode as the media server lists it for one user. */
export interface MediaItem {
  id: string;
  type: "Movie" | "Episode";
  name: string;
  year: number | null;
  /** `Tmdb`, `Imdb`, `Tvdb`, as the server names them. */
  providerIds: Record<string, string>;
  seriesId: string | null;
  seriesName: string | null;
  season: number | null;
  number: number | null;
  /** The last episode of a multi-episode file (Jellyfin and Emby `IndexNumberEnd`): S3E18-21 has 21. */
  numberEnd?: number | null;
  /** The day the episode first aired, `YYYY-MM-DD` (the server's `PremiereDate`). */
  airDate?: string | null;
  playCount: number;
  /** Milliseconds; null when the server has no date (marked played by hand). */
  lastPlayedAt: number | null;
  played: boolean;
  /** Milliseconds; what a viewing has to reach to count in a playback log (`playback.ts`). */
  runtimeMs?: number | null;
}

/** A series on the media server, for the episodes that name it. */
export interface MediaSeries {
  id: string;
  name: string;
  year: number | null;
  providerIds: Record<string, string>;
}

/** What the poll saw last time for an item. */
export interface ItemState {
  playCount: number;
  lastPlayedAt: number | null;
}

/** What the server says about an episode, for the matching of one TMDB does not have at that number. */
export interface EpisodeHint {
  name: string;
  airDate: string | null;
  /** The server's series, to ask how many episodes it has in the season. */
  seriesId: string | null;
  /** How many episodes the server has in this season; null when not asked or not known. */
  seasonCount: number | null;
}

/**
 * One item's part: its lookup (the film, or its series), the episode it asks for, and its
 * viewings. Kept together so an item that cannot be matched can wait, viewings and all, and be
 * matched later with exactly the same viewings.
 */
export interface MediaPart {
  itemId: string;
  kind: "movie" | "tv";
  label: string;
  lookup: Lookup | null;
  episode: EpisodeAsk | null;
  events: PendingEvent[];
  /** Why it cannot even be looked up: no series, or no season and episode number. */
  missing: "title" | "episode" | null;
  /** An episode's own facts, kept with it in the queue so a later try can match it by other rules. */
  hint?: EpisodeHint;
}

/** The longest run of episodes one file may hold. */
const MAX_RANGE = 24;

const pid = (ids: Record<string, string>, name: string) => {
  const hit = Object.entries(ids)
    .find(([k]) => k.toLowerCase() === name)?.[1]
    ?.trim();
  return hit || undefined;
};
const num = (s: string | undefined) => {
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export function lookupFor(
  ref: string,
  kind: "movie" | "tv",
  x: { name: string; year: number | null; providerIds: Record<string, string> },
): Lookup {
  const tmdb = num(pid(x.providerIds, "tmdb"));
  const imdb = pid(x.providerIds, "imdb");
  const tvdb = kind === "tv" ? num(pid(x.providerIds, "tvdb")) : undefined;
  return {
    ref,
    kind,
    ...(tmdb ? { tmdb } : {}),
    ...(imdb && /^tt\d{5,10}$/.test(imdb) ? { imdb } : {}),
    ...(tvdb ? { tvdb } : {}),
    title: x.name,
    year: x.year,
  };
}

/**
 * What an item is, apart from its viewings: its film or series to look up, and the episode. The
 * references are the server's, so the same film or series has the same one for everyone there.
 */
export function mediaPartOf(
  it: MediaItem,
  series: Map<string, MediaSeries>,
  serverId: string,
): Omit<MediaPart, "events"> {
  if (it.type === "Movie") {
    return {
      itemId: it.id,
      kind: "movie",
      label: it.year ? `${it.name} (${it.year})` : it.name,
      lookup: lookupFor(`media:${serverId}:item:${it.id}`, "movie", it),
      episode: null,
      missing: null,
    };
  }
  const s = it.seriesId ? series.get(it.seriesId) : undefined;
  const numbered = it.season !== null && it.number !== null;
  const name = s?.name ?? it.seriesName ?? it.name;
  return {
    itemId: it.id,
    kind: "tv",
    label: numbered ? `${name} · S${it.season}E${it.number}` : `${name} · ${it.name}`,
    lookup: s ? lookupFor(`media:${serverId}:series:${s.id}`, "tv", s) : null,
    episode: numbered ? { season: it.season as number, number: it.number as number } : null,
    missing: !s ? "title" : !numbered ? "episode" : null,
    hint: {
      name: it.name,
      airDate: it.airDate ?? null,
      seriesId: it.seriesId,
      seasonCount: null,
    },
  };
}

/**
 * The viewings in a set of items, for one app user. `history` (the first import): one viewing
 * on the last played day and `playCount − 1` without a date, or one without a date when there is
 * none. With `plays` (the viewings in Jellyfin's Playback Reporting log, newest first, by item)
 * the history is the same slots with their real dates: the newest play takes the first slot, the
 * next the second, and so on; slots the log does not explain stay as `UserData` has them, and a
 * log with more plays than the play count adds slots. A slot has the same ID with or without the
 * log, so importing again never counts a viewing twice. With `known` (the poll): one viewing at the new last-played moment of each item played
 * since. The IDs carry the server, the app user and the item, so they are stable and never shared.
 */
export function mediaParts(
  items: MediaItem[],
  series: Map<string, MediaSeries>,
  o: {
    source: string;
    serverId: string;
    userId: string;
    known?: Map<string, ItemState> | undefined;
    plays?: Map<string, number[]> | undefined;
    /**
     * How many sessions the log has for each item, short ones included. Jellyfin raises the play
     * count on every stop, so a count the sessions explain is the log's alone; plays beyond them
     * came before the log began and stay as undated viewings. Without it the log covers the item.
     */
    sessions?: Map<string, number> | undefined;
    /**
     * Items marked played in bulk (`bulkMarked`): their server date is not a viewing time, and for
     * an item the log covers, the mark's raise of the play count is not a play.
     */
    bulk?: Set<string> | undefined;
  },
): MediaPart[] {
  const parts: MediaPart[] = [];
  for (const it of items) {
    if (it.playCount <= 0 && !it.played) continue;
    const key = `${o.serverId}:${o.userId}:${it.id}`;
    const part = mediaPartOf(it, series, o.serverId);

    const ref = part.lookup?.ref ?? `media:${o.serverId}:item:${it.id}`;
    const events: PendingEvent[] = [];
    // One file can hold several episodes (S3E18-21): each gets its own viewing, same date.
    const span =
      part.episode && it.numberEnd && it.number !== null && it.numberEnd > it.number
        ? Math.min(it.numberEnd - it.number, MAX_RANGE)
        : 0;
    const add = (id: string, when: number | null, precision: "exact" | "day" | "unknown") => {
      for (let k = 0; k <= span; k++) {
        events.push({
          id: k === 0 ? id : importId(o.source, `${id}+${k}`, when),
          ref,
          watchedAt: when === null ? null : new Date(when).toISOString(),
          precision,
          ...(part.episode
            ? { episode: { season: part.episode.season, number: (part.episode.number ?? 0) + k } }
            : {}),
        });
      }
    };
    const at = it.lastPlayedAt;
    if (o.known) {
      const k = o.known.get(it.id);
      if (at !== null && (!k || k.lastPlayedAt === null || at > k.lastPlayedAt)) {
        // A bulk mark's date is no viewing time: the viewing stays, undated.
        if (o.bulk?.has(it.id)) add(importId(o.source, `${key}:${at}`, at), null, "unknown");
        else add(importId(o.source, `${key}:${at}`, at), at, "exact");
      } else if (at === null && !k) {
        add(importId(o.source, `${key}:undated`, null), null, "unknown");
      } else continue;
    } else {
      // The server keeps one date: the others of a play count become viewings without one.
      // Slot 0 is the newest play, which the server dates; the log dates as many slots as it has.
      const logged = o.plays?.get(it.id) ?? [];
      // The server's last play comes after the newest logged viewing and its end: the log missed
      // it (finished the next day, or skipped ahead). Slot 0 stays the server's, the log dates the rest.
      // Only when the play count leaves room for a play beyond the sessions: a later date on a
      // count the sessions already explain is a mark or a partial look, not another viewing.
      const seen = o.sessions?.get(it.id);
      const after =
        at !== null &&
        logged[0] !== undefined &&
        at > logged[0] + (it.runtimeMs ?? UNKNOWN_RUNTIME_MIN_SECONDS * 1000) + SESSION_GAP_MS;
      // A last date after the log that is part of a bulk mark (a season marked played after it was
      // watched) is the mark: Jellyfin raised the count for it, and it is no viewing.
      const marked = after && o.bulk?.has(it.id) === true;
      const count = marked ? it.playCount - 1 : it.playCount;
      const missed = after && !marked && count > (seen ?? logged.length);
      const dated: (number | undefined)[] = missed ? [undefined, ...logged] : logged;
      // Jellyfin raises the play count on every stop and restart: where the log covers the item,
      // its viewings are the viewings and the count adds none.
      // Plays the sessions do not explain happened before the log began: they stay, undated.
      const before =
        logged.length > 0 && seen !== undefined
          ? Math.max(0, count - Math.max(seen + (missed ? 1 : 0), dated.length))
          : 0;
      const slots = logged.length > 0 ? dated.length + before : Math.max(it.playCount, 1);
      // Marked played in bulk (and not in the log): its date says nothing, so slot 0 is undated too.
      const bulk = logged.length === 0 && at !== null && o.bulk?.has(it.id) === true;
      for (let n = 0; n < slots; n++) {
        const id = importId(o.source, `${key}:${n}`, n === 0 && !bulk ? at : null);
        const when = dated[n];
        if (when !== undefined) add(id, when, "exact");
        else if (n === 0 && !bulk) add(id, at, at === null ? "unknown" : "day");
        else add(id, null, "unknown");
      }
    }
    parts.push({ ...part, events });
  }
  return parts;
}

/** The parts as one batch for `applyMatches` and `episodeAsks`; parts that cannot be looked up stay out. */
export function partsPending(parts: MediaPart[]): PendingResult {
  const out = emptyPending();
  const lookups = new Map<string, Lookup>();
  const seen = new Set<string>();
  for (const p of parts) {
    if (!p.lookup || p.missing) continue;
    lookups.set(p.lookup.ref, p.lookup);
    for (const e of p.events) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.events.push(e);
    }
  }
  out.lookups = [...lookups.values()];
  return out;
}

/**
 * Whether each part found its title and episode. A title of the other kind (a film TMDB knows as
 * a series) counts as not found, as does an episode the series does not have, so nothing leaves the
 * queue without its viewings being recorded.
 */
export function partOutcome(
  p: MediaPart,
  matches: Map<string, string | null>,
  answers: Map<string, number | null>,
): "title" | "episode" | null {
  if (p.missing) return p.missing;
  const key = p.lookup ? (matches.get(p.lookup.ref) ?? null) : null;
  if (!key?.startsWith(`${p.kind}:`)) return "title";
  if (p.episode && (answers.get(episodeAnswerKey(key, p.episode)) ?? null) === null)
    return "episode";
  return null;
}
