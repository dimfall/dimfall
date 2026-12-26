/**
 * The words in push messages. The server writes them because a push arrives with the app closed;
 * English, like the web app (engineering §6). They follow the spoiler shield (ADR 0018).
 */

import { PRODUCT_NAME } from "@dimfall/core";

const code = (season: number, number: number) => `S${season}E${number}`;

/** An aired episode as a message is written about it. */
export interface Item {
  kind: string;
  title: string;
  season: number;
  number: number;
  episodeName: string | null;
  titleKey: string;
}

/** The push message for one episode. */
export function single(i: Item, shield: boolean): { title: string; body: string; url: string } {
  const name = !shield && i.episodeName ? ` · ${i.episodeName}` : "";
  const body =
    i.kind === "new_season"
      ? `Season ${i.season} has started: ${code(i.season, i.number)}${name}`
      : i.kind === "returning"
        ? `Back with ${code(i.season, i.number)}${name}`
        : `${code(i.season, i.number)}${name} is out`;
  return { title: i.title, body, url: `/title/${i.titleKey}` };
}

/** Several at once (a digest, or a busy evening): titles and codes, never episode names. */
export function summary(items: Item[]): { title: string; body: string; url: string } {
  const shown = items.slice(0, 3).map((i) => `${i.title} ${code(i.season, i.number)}`);
  const more = items.length - shown.length;
  return {
    title: "New episodes",
    body: more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", "),
    url: "/",
  };
}

/** A title someone requested through Seerr is on the media server now. */
export function onServer(title: string, titleKey: string) {
  return { title, body: "Is on your server now", url: `/title/${titleKey}` };
}

const SERVER_PAGE = "/discover?tab=server";

/** Titles from my watchlist that arrived on my server together. */
export function arrivals(titles: string[], count: number) {
  const more = count - titles.length;
  return {
    title: `${count} titles from your watchlist`,
    body: `${titles.join(", ")}${more > 0 ? ` and ${more} more` : ""}: on your server now`,
    url: SERVER_PAGE,
  };
}

/** Friday's overview of what is new on my server. */
export function serverWeek(films: number, series: number, first: string) {
  const parts = [
    films ? `${films} ${films === 1 ? "film" : "films"}` : "",
    // "Series" reads the same for one and for many.
    series ? `${series} series` : "",
  ].filter(Boolean);
  return {
    title: "New on your server this week",
    body: `${parts.join(" and ")}, with ${first}`,
    url: SERVER_PAGE,
  };
}

/** A new film or series with someone I follow. */
export function personNew(person: string, title: string, titleKey: string, soon: boolean) {
  return {
    title: person,
    body: soon ? `${title} is coming` : `New: ${title}`,
    url: `/title/${titleKey}`,
  };
}

/** A newer release of the app itself, for the admins of a self-hosted instance. */
export function updateAvailable(version: string) {
  return {
    title: `${PRODUCT_NAME} ${version} is available`,
    body: "Open Manage to see what is new and how to update",
    url: "/manage#updates",
  };
}

/** December: the year in review is there to open. */
export function yearReview(year: string) {
  return {
    title: `Your ${year} in review`,
    body: "Your year in films and series, card by card",
    url: `/review/${year}`,
  };
}

/** The message of the test notification. */
export const testMessage = () => ({
  title: "Notifications work",
  body: "This device will get a message when new episodes air.",
  url: "/",
});
