import { z } from "zod";
import { importId } from "./ids.ts";
import { emptyPending, type Lookup, type PendingResult } from "./matched.ts";
import { parseMoment } from "./when.ts";

/**
 * The Simkl JSON backup (Export page, "Download backup": a ZIP with one JSON file). Simkl does not
 * publish a sample of that file, only that it holds the lists of movies, shows and anime with their
 * IDs, ratings and the complete episode list. The reader therefore follows the documented shape of
 * Simkl's own `GET /sync/all-items?extended=full&episode_watched_at=yes` (`shows`, `movies` and
 * `anime` arrays), and is tolerant: the arrays may sit one level down, unknown keys are ignored and
 * every entry is checked on its own. See ADR 0023 for the sources and what is still open.
 *
 * - A title is matched by its TMDB ID, else its IMDb ID, else its TVDB ID, else name and year
 *   (anime often has only MAL/AniDB IDs, which TMDB does not use).
 * - Episodes come from `seasons[].episodes[]` with `watched_at` where present; anime episodes use
 *   Simkl's own TVDB mapping (`tvdb.season`/`tvdb.episode`) when it is there. An episode that has
 *   no season to put it in is counted as unusable rather than guessed.
 * - A film is seen when it is completed or has a watch date. `plantowatch` is the watchlist.
 *   Dropped and on-hold titles are no history: only their watched episodes count.
 * - `user_rating` is 1 to 10, and becomes half stars like Trakt's.
 */

const id = z.union([z.string(), z.number()]).nullish();
const media = z
  .object({
    title: z.string().nullish(),
    year: z.number().nullish(),
    ids: z.object({ tmdb: id, imdb: id, tvdb: id, simkl: id }).passthrough().nullish(),
  })
  .passthrough();
const episode = z
  .object({
    number: z.number().int().nullish(),
    watched_at: z.string().nullish(),
    tvdb: z.object({ season: z.number().int(), episode: z.number().int() }).partial().nullish(),
  })
  .passthrough();
const entry = z
  .object({
    status: z.string().nullish(),
    user_rating: z.number().nullish(),
    user_rated_at: z.string().nullish(),
    added_to_watchlist_at: z.string().nullish(),
    last_watched_at: z.string().nullish(),
    anime_type: z.string().nullish(),
    is_rewatch: z.boolean().nullish(),
    show: media.nullish(),
    movie: media.nullish(),
    seasons: z
      .array(z.object({ number: z.number().int().nullish(), episodes: z.array(z.unknown()) }))
      .nullish(),
  })
  .passthrough();

type Kind = "shows" | "movies" | "anime";
const KINDS: Kind[] = ["shows", "movies", "anime"];

/** The entries per list, wherever in the file the lists are: at the top or one level down. */
function lists(json: unknown): Partial<Record<Kind, unknown[]>> | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const find = (o: Record<string, unknown>) => {
    const out: Partial<Record<Kind, unknown[]>> = {};
    for (const k of KINDS) if (Array.isArray(o[k])) out[k] = o[k] as unknown[];
    return Object.keys(out).length > 0 ? out : null;
  };
  const top = find(json as Record<string, unknown>);
  if (top) return top;
  for (const v of Object.values(json)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const inner = find(v as Record<string, unknown>);
      if (inner) return inner;
    }
  }
  return null;
}

/** True when the JSON looks like a Simkl backup. */
export const isSimklExport = (json: unknown) => lists(json) !== null;

const num = (v: string | number | null | undefined) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
};
const imdbId = (v: string | number | null | undefined) =>
  typeof v === "string" && /^tt\d{5,10}$/.test(v) ? v : null;
const when = (s: string | null | undefined) => (s ? parseMoment(s) : null);
const iso = (ms: number | null) => new Date(ms ?? 0).toISOString();

/** Reads the Simkl backup into lookups, viewings, ratings and the watchlist. */
export function parseSimkl(files: { name: string; json: unknown }[]): PendingResult {
  const out = emptyPending();
  const looked = new Map<string, Lookup>();
  const events = new Map<string, PendingResult["events"][number]>();
  const wanted = new Set<string>();
  const rated = new Set<string>();

  for (const file of files) {
    const found = lists(file.json);
    if (!found) continue;
    for (const kind of KINDS) {
      for (const raw of found[kind] ?? []) {
        const parsed = entry.safeParse(raw);
        if (!parsed.success) {
          out.skipped.unknownKind++;
          continue;
        }
        const e = parsed.data;
        // Synthesised rewatch sessions repeat what the episodes already say.
        if (e.is_rewatch) continue;
        const item = kind === "movies" ? (e.movie ?? e.show) : (e.show ?? e.movie);
        const title = item?.title?.trim() || undefined;
        const tmdb = num(item?.ids?.tmdb);
        const imdb = imdbId(item?.ids?.imdb);
        const tvdb = num(item?.ids?.tvdb);
        const simkl = num(item?.ids?.simkl);
        if (!item || (!tmdb && !imdb && !tvdb && !title)) {
          out.skipped.noId++;
          continue;
        }
        const isFilm = kind === "movies" || (kind === "anime" && e.anime_type === "movie");
        const tmdbKind = isFilm ? "movie" : "tv";
        const ref = simkl
          ? `simkl:${simkl}`
          : `simkl:${tmdb ?? imdb ?? tvdb ?? `${title?.toLowerCase()}:${item.year ?? ""}`}:${tmdbKind}`;
        const lookup = () => {
          if (looked.has(ref)) return;
          looked.set(ref, {
            ref,
            kind: tmdbKind,
            ...(tmdb ? { tmdb } : {}),
            ...(imdb ? { imdb } : {}),
            ...(tvdb && !isFilm ? { tvdb } : {}),
            ...(title ? { title } : {}),
            ...(item.year ? { year: item.year } : {}),
          });
        };

        if (isFilm) {
          const at = when(e.last_watched_at);
          if (e.last_watched_at && at === null) out.skipped.badDate++;
          if (e.status === "completed" || at !== null) {
            lookup();
            const eid = importId("simkl", ref, at);
            events.set(eid, {
              id: eid,
              ref,
              watchedAt: at === null ? null : iso(at),
              precision: at === null ? "unknown" : "exact",
            });
          }
        } else {
          for (const season of e.seasons ?? []) {
            for (const rawEp of season.episodes) {
              const ep = episode.safeParse(rawEp);
              if (!ep.success) {
                out.skipped.unknownKind++;
                continue;
              }
              const s = ep.data.tvdb?.season ?? season.number;
              const n = ep.data.tvdb?.episode ?? ep.data.number;
              if (s == null || n == null || s < 0 || n < 0) {
                out.skipped.unknownKind++;
                continue;
              }
              const at = when(ep.data.watched_at);
              if (ep.data.watched_at && at === null) {
                out.skipped.badDate++;
                continue;
              }
              lookup();
              const eid = importId("simkl", `${ref}|${s}|${n}`, at);
              events.set(eid, {
                id: eid,
                ref,
                watchedAt: at === null ? null : iso(at),
                precision: at === null ? "unknown" : "exact",
                episode: { season: s, number: n },
              });
            }
          }
        }

        const stars = e.user_rating;
        if (typeof stars === "number" && Number.isInteger(stars) && stars >= 1 && stars <= 10) {
          if (!rated.has(ref)) {
            rated.add(ref);
            lookup();
            out.ratings.push({ ref, rating: stars / 2, at: iso(when(e.user_rated_at)) });
          }
        }

        if (e.status === "plantowatch" && !wanted.has(ref)) {
          wanted.add(ref);
          lookup();
          out.watchlist.push({ ref, at: iso(when(e.added_to_watchlist_at)) });
        }
      }
    }
  }
  out.events = [...events.values()];
  out.lookups = [...looked.values()];
  return out;
}
