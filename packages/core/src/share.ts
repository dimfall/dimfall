import { type TitleKey, titleKey } from "./catalog.ts";

/**
 * "Share to add": what a shared link or text points at. TMDB links resolve directly,
 * IMDb links through TMDB's lookup by external ID, the rest become a search.
 */
export type ShareTarget =
  | { type: "title"; key: TitleKey }
  | { type: "imdb"; imdbId: string }
  | { type: "search"; query: string; kind?: "movie" | "tv"; year?: number }
  | { type: "none" };

/** The fields of a Web Share Target request. */
export interface Shared {
  url?: string | null;
  title?: string | null;
  text?: string | null;
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/i;

/** "the-lantern-keepers-2021" → { query: "the lantern keepers", year: 2021 } */
function fromSlug(slug: string): { query: string; year?: number } {
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    // A malformed escape: use the slug as it is.
  }
  const clean = decoded.replace(/[-_]+/g, " ").trim();
  const m = /^(.*?)\s+((?:19|20)\d{2})$/.exec(clean);
  if (m?.[1]) return { query: m[1], year: Number(m[2]) };
  return { query: clean };
}

function search(query: string, extra: { kind?: "movie" | "tv"; year?: number } = {}): ShareTarget {
  const q = query.trim();
  if (!q) return { type: "none" };
  return { type: "search", query: q, ...extra };
}

function fromUrl(raw: string): ShareTarget | undefined {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  const host = u.hostname.replace(/^(www|m)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);

  if (host === "themoviedb.org") {
    const i = parts.findIndex((p) => p === "movie" || p === "tv");
    const id = Number.parseInt(parts[i + 1] ?? "", 10);
    if (i >= 0 && id > 0) return { type: "title", key: titleKey(parts[i] as "movie" | "tv", id) };
  }
  if (host === "imdb.com" || host.endsWith(".imdb.com")) {
    const id = /tt\d{5,10}/.exec(u.pathname)?.[0];
    if (id) return { type: "imdb", imdbId: id };
  }
  if (host === "letterboxd.com") {
    const i = parts.indexOf("film");
    if (i >= 0 && parts[i + 1]) {
      const { query, year } = fromSlug(parts[i + 1] as string);
      return search(query, { kind: "movie", ...(year ? { year } : {}) });
    }
  }
  if (host === "trakt.tv") {
    const i = parts.findIndex((p) => p === "movies" || p === "shows");
    if (i >= 0 && parts[i + 1]) {
      const { query, year } = fromSlug(parts[i + 1] as string);
      return search(query, {
        kind: parts[i] === "movies" ? "movie" : "tv",
        ...(year ? { year } : {}),
      });
    }
  }
  if (host === "justwatch.com") {
    // /be/film/northbound, /nl/serie/the-lantern-keepers, /us/movie/..., /us/tv-show/...
    const kindWord = parts[1] ?? "";
    const slug = parts[2];
    if (slug) {
      const kind = /^(film|movie|filme|pelicula)$/.test(kindWord)
        ? "movie"
        : /^(serie|series|tv-show|tv-series)$/.test(kindWord)
          ? "tv"
          : undefined;
      return search(fromSlug(slug).query, kind ? { kind } : {});
    }
  }
  return undefined;
}

/** Netflix and YouTube links carry no usable ID: their shared title is the search. */
function cleanTitle(title: string): string {
  // Titles are short; the cap bounds what the patterns below can cost on hostile input.
  return (
    title
      .slice(0, 300)
      .replace(/(?<!\s)\s*[|–-]\s*(Netflix|YouTube|IMDb|Letterboxd|JustWatch|Trakt).*$/is, "")
      // "Name - Official Trailer", "Name (Trailer)", "Name Official Teaser"; not "Trailer Park Boys".
      .replace(/(?<!\s)\s+(?:[-–|:(]\s*(?:official\s+)?|official\s+)(trailer|teaser)\b.*$/is, "")
      .replace(/^Watch\s+/i, "")
      .trim()
  );
}

/** What a shared link or text points at. */
export function parseShare(s: Shared): ShareTarget {
  const url = s.url || URL_IN_TEXT.exec(s.text ?? "")?.[0] || URL_IN_TEXT.exec(s.title ?? "")?.[0];
  if (url) {
    const hit = fromUrl(url);
    if (hit) return hit;
  }
  const title = s.title?.trim();
  if (title && !URL_IN_TEXT.test(title)) return search(cleanTitle(title));
  const text = s.text?.replace(URL_IN_TEXT, "").trim();
  if (text) return search(cleanTitle(text));
  return { type: "none" };
}
