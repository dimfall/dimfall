import { importId } from "../import/ids.ts";
import type { PendingEvent } from "../import/matched.ts";
import { UNKNOWN_RUNTIME_MIN_SECONDS } from "./playback.ts";
import { type MediaItem, type MediaPart, type MediaSeries, mediaParts } from "./server.ts";

/**
 * The Jellyfin plugin's sessions (ADR 0024): which one is a viewing, and how one viewing that
 * both the plugin and the poll see is counted once. Pure.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Added on both sides of a session before asking whether a date lies inside it. */
export const SESSION_SLACK_MS = 2 * MINUTE;
/** After this long without a status the poll no longer waits for a session to end. */
export const PLAYING_SILENCE_MS = 15 * MINUTE;
/** How long a pairing code works. */
export const PAIRING_CODE_MS = 10 * MINUTE;
/** The longest a session may be, and the longest the poll waits for one. */
export const PLAYING_MAX_MS = DAY;
/** Events older than this are refused. */
export const EVENT_MAX_AGE_MS = 30 * DAY;
/** How far ahead of ours the media server's clock may run before an event is "in the future". */
export const EVENT_FUTURE_MS = 5 * MINUTE;
/** A mark unmarked within this long was a slip. */
export const SLIP_MS = DAY;
/** A mark this close to our own write, in the same direction, is its echo. */
export const ECHO_MS = 5 * MINUTE;
/** A multi-episode file holds at most this many episodes after the first. */
const MAX_EXTRA_EPISODES = 24;

export interface Span {
  startedAt: number;
  endedAt: number;
}

/**
 * A session is a viewing when the last position the player itself reported is past the server's
 * own played percentage; without a runtime, when twenty minutes were played.
 */
export function sessionCounts(s: {
  positionSeconds: number | null;
  runtimeSeconds: number | null;
  playedPercentage: number;
  playedSeconds: number;
}): boolean {
  if (!s.runtimeSeconds) return s.playedSeconds >= UNKNOWN_RUNTIME_MIN_SECONDS;
  if (s.positionSeconds === null) return false;
  return (
    s.positionSeconds >= s.runtimeSeconds ||
    (s.positionSeconds * 100) / s.runtimeSeconds > s.playedPercentage
  );
}

/** Whether another record of a playback, from start to end, is of this session. */
export const overlapsSession = (start: number, end: number, s: Span) =>
  start <= s.endedAt + SESSION_SLACK_MS && end >= s.startedAt - SESSION_SLACK_MS;

export const inSession = (at: number | null, s: Span) => at !== null && overlapsSession(at, at, s);

export const coveredBy = (at: number | null, spans: Span[]) => spans.some((s) => inSession(at, s));

/** Whether the poll still leaves an item alone that the plugin listed as playing. */
export const stillPlaying = (startedAt: number, statusAt: number | null, now: number) =>
  statusAt !== null && now - statusAt <= PLAYING_SILENCE_MS && now - startedAt <= PLAYING_MAX_MS;

export function eventAge(at: number, now: number): "too_old" | "in_future" | null {
  if (now - at > EVENT_MAX_AGE_MS) return "too_old";
  return at - now > EVENT_FUTURE_MS ? "in_future" : null;
}

export const isEcho = (
  played: boolean,
  at: number,
  written: { at: number; played: boolean } | null,
) => written !== null && written.played === played && Math.abs(at - written.at) <= ECHO_MS;

export const isSlip = (markedAt: number, unmarkedAt: number) =>
  unmarkedAt - markedAt >= -ECHO_MS && unmarkedAt - markedAt <= SLIP_MS;

/** Whether a dotted version is below another; missing parts count as 0. */
export function olderThan(version: string, min: string): boolean {
  const a = version.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const b = min.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

interface SessionRef {
  source: string;
  serverId: string;
  userId: string;
  eventId: string;
  startedAt: number;
}

/**
 * The viewing IDs a session can have: made of the server, the person and the event's ID. The
 * second and later ones are for the other episodes of a multi-episode file.
 */
export function sessionViewingIds(o: SessionRef): string[] {
  const first = importId(o.source, `${o.serverId}:${o.userId}:plugin:${o.eventId}`, o.startedAt);
  return [
    first,
    ...Array.from({ length: MAX_EXTRA_EPISODES }, (_, i) =>
      importId(o.source, `${first}+${i + 1}`, o.startedAt),
    ),
  ];
}

/** The part of an item with the one viewing a counted session is, dated by its start. */
export function sessionPart(
  item: MediaItem,
  series: Map<string, MediaSeries>,
  o: SessionRef,
): MediaPart {
  const [part] = mediaParts(
    [{ ...item, played: true, playCount: 1, lastPlayedAt: o.startedAt }],
    series,
    { ...o, known: new Map() },
  ) as [MediaPart];
  const ids = sessionViewingIds(o);
  return { ...part, events: part.events.map((e, i) => ({ ...e, id: ids[i] as string })) };
}

/**
 * What an import may make of items that have kept sessions: a date inside a session is that
 * session, not another viewing, and since every start raised the play count, one viewing without
 * a date goes for each session not met that way. Viewings stored already (`stored`) stay.
 */
export function withoutSessionPlays(
  parts: MediaPart[],
  spans: Map<string, Span[]>,
  stored: Set<string>,
): MediaPart[] {
  return parts.map((p) => {
    const mine = spans.get(p.itemId);
    if (!mine) return p;
    const drop = new Set<string>();
    const byEpisode = new Map<number, PendingEvent[]>();
    for (const e of p.events) {
      const n = e.episode?.number ?? 0;
      byEpisode.set(n, [...(byEpisode.get(n) ?? []), e]);
    }
    for (const events of byEpisode.values()) {
      const inside = events.filter(
        (e) => e.watchedAt !== null && coveredBy(Date.parse(e.watchedAt), mine),
      );
      for (const e of inside) if (!stored.has(e.id)) drop.add(e.id);
      const undated = events.filter((e) => e.watchedAt === null && !stored.has(e.id));
      for (const e of undated.slice(0, Math.max(0, mine.length - inside.length))) drop.add(e.id);
    }
    return { ...p, events: p.events.filter((e) => !drop.has(e.id)) };
  });
}
