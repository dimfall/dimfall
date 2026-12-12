import { z } from "zod";

// Title keys and the state of a title, shared by the server and the web app.

/** A title as `app.db` refers to it: the TMDB kind and ID (ADR 0017). */
export type TitleKind = "movie" | "tv";
/** `movie:603` or `tv:1399`. */
export type TitleKey = `${TitleKind}:${number}`;

/** Accepts a title key and types it as one. */
export const titleKeySchema = /* @__PURE__ */ z
  .string()
  .regex(/^(movie|tv):[1-9]\d{0,9}$/, "A title key looks like movie:603 or tv:1399")
  .transform((s) => s as TitleKey);

/** Builds the key for a TMDB title. */
export function titleKey(kind: TitleKind, tmdbId: number): TitleKey {
  return `${kind}:${tmdbId}`;
}

/** Splits a title key into its kind and TMDB ID. */
export function parseTitleKey(key: TitleKey): { kind: TitleKind; tmdbId: number } {
  const [kind, id] = key.split(":") as [TitleKind, string];
  return { kind, tmdbId: Number(id) };
}

/**
 * The state of a series itself, shown on title pages, Up Next, Library and the calendar.
 * Films are `released` or `upcoming`.
 */
export type ShowState = "returning" | "ended" | "cancelled" | "upcoming" | "released";

/** The `ShowState` from TMDB's status and the first air or release date (ISO days). */
export function showState(
  kind: TitleKind,
  tmdbStatus: string | null | undefined,
  firstAirOrRelease: string | null | undefined,
  today: string,
): ShowState {
  const status = (tmdbStatus ?? "").toLowerCase();
  const notYet = !firstAirOrRelease || firstAirOrRelease > today;
  if (kind === "movie") return notYet ? "upcoming" : "released";
  if (status === "canceled" || status === "cancelled") return "cancelled";
  if (status === "ended") return "ended";
  if (notYet || status === "planned" || status === "pilot") return "upcoming";
  return "returning";
}
