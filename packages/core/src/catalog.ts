import { z } from "zod";

/** A title as `app.db` refers to it: the TMDB kind and ID (ADR 0017). */
export type TitleKind = "movie" | "tv";
export type TitleKey = `${TitleKind}:${number}`;

export const titleKeySchema = /* @__PURE__ */ z
  .string()
  .regex(/^(movie|tv):[1-9]\d{0,9}$/, "A title key looks like movie:603 or tv:1399")
  .transform((s) => s as TitleKey);

export function titleKey(kind: TitleKind, tmdbId: number): TitleKey {
  return `${kind}:${tmdbId}`;
}

export function parseTitleKey(key: TitleKey): { kind: TitleKind; tmdbId: number } {
  const [kind, id] = key.split(":") as [TitleKind, string];
  return { kind, tmdbId: Number(id) };
}

/**
 * The state of a series itself, shown on title pages, Up Next, Library and the calendar
 *. Films are `released` or `upcoming`.
 */
export type ShowState = "returning" | "ended" | "cancelled" | "upcoming" | "released";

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
