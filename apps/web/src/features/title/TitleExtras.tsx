// The trailer links and the facts on the title page.
import { Link } from "@tanstack/react-router";
import { ExternalLink, Play } from "lucide-react";
import { m } from "../../i18n.ts";
import { formatDate, minutesLabel } from "../../lib.ts";
import { languageName } from "../../platform/index.ts";
import { Collapsible } from "../../ui/Collapsible.tsx";
import { TitleRail } from "../browse/TitleRail.tsx";
import { useCollection, useLibrary, useRecommendations } from "../tracking/queries.ts";
import type { TitleView } from "../tracking/types.ts";

const link =
  "inline-flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-raised px-4 t-label text-ink outline-hidden hover:bg-raised-2 focus-visible:outline-2 focus-visible:outline-accent";

const VIDEO_LABEL: Record<string, () => string> = {
  Trailer: () => m.video_trailer(),
  Teaser: () => m.video_teaser(),
  Clip: () => m.video_clip(),
  Featurette: () => m.video_featurette(),
  "Behind the Scenes": () => m.video_behind(),
};

const watch = (key: string) => `https://www.youtube.com/watch?v=${encodeURIComponent(key)}`;

/**
 * The trailer and the other videos, as links to YouTube. Never embedded: an embed would load
 * YouTube (and its tracking) for everyone who opens the page; a link only for whoever chooses to
 * watch.
 */
export function Videos({ view }: { view: TitleView }) {
  const all = view.extras?.videos ?? [];
  const trailer = view.extras?.trailer;
  // Titles fetched before the list existed still have their trailer.
  const list = all.length > 0 ? all : trailer ? [{ ...trailer, type: "Trailer" }] : [];
  if (list.length === 0) return null;
  const [first, ...rest] = list;
  if (!first) return null;
  return (
    <Collapsible title={m.title_videos()}>
      <div>
        <a href={watch(first.key)} target="_blank" rel="noopener noreferrer" className={link}>
          <Play size={18} aria-hidden="true" />
          {m.title_trailer()}
          <ExternalLink size={14} aria-hidden="true" className="text-ink-muted" />
        </a>
      </div>
      {rest.length > 0 && (
        <ul className="flex flex-col">
          {rest.map((v) => (
            <li key={v.key}>
              <a
                href={watch(v.key)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[var(--size-tap)] items-center justify-between gap-3 rounded-md px-1 t-secondary outline-hidden hover:text-ink-muted focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="min-w-0 truncate">{v.name}</span>
                <span className="flex flex-none items-center gap-1 t-meta text-ink-muted">
                  {(VIDEO_LABEL[v.type] ?? (() => v.type))()}
                  <ExternalLink size={12} aria-hidden="true" />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Collapsible>
  );
}

/** Who made it and the plain facts. Rows without a value are left out. */
export function Facts({ view }: { view: TitleView }) {
  const x = view.extras;
  const isSeries = view.kind === "tv";
  const rows: [string, string][] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value) rows.push([label, value]);
  };
  if (x) {
    add(m.facts_directed(), x.directors.join(", "));
    add(m.facts_written(), x.writers.join(", "));
    add(m.facts_created(), x.creators.join(", "));
    add(m.facts_network(), x.networks.map((n) => n.name).join(", "));
    add(m.facts_studio(), x.companies.join(", "));
  }
  add(isSeries ? m.facts_first_aired() : m.facts_released(), formatDate(view.firstDate));
  if (isSeries && view.state === "ended") add(m.facts_last_aired(), formatDate(view.lastAirDate));
  if (!isSeries) add(m.facts_runtime(), minutesLabel(view.runtime));
  if (view.originalLanguage) add(m.facts_language(), languageName(view.originalLanguage));
  if (view.title !== view.originalTitle) add(m.facts_original_title(), view.originalTitle);
  if (rows.length === 0 && !view.imdbId) return null;

  return (
    <Collapsible title={m.facts_title()}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr_auto_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="t-secondary text-ink-muted">{label}</dt>
            <dd className="t-secondary">{value}</dd>
          </div>
        ))}
      </dl>
      {view.imdbId && (
        <div>
          <a
            href={`https://www.imdb.com/title/${encodeURIComponent(view.imdbId)}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 t-label text-accent outline-hidden focus-visible:underline"
          >
            {m.facts_imdb()}
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        </div>
      )}
    </Collapsible>
  );
}

/** "More like this": TMDB's recommendations, with the quick-add. Hidden when there are none. */
export function MoreLikeThis({ view }: { view: TitleView }) {
  const q = useRecommendations(view.key);
  if (q.isError || (q.data && q.data.length === 0)) return null;
  return <TitleRail title={m.title_more_like_this()} items={q.data ?? []} pending={q.isPending} />;
}

/** A film series in release order, with how many of its films I have seen. */
export function Franchise({ view }: { view: TitleView }) {
  const q = useCollection(view.kind === "movie" ? view.collectionId : null);
  const library = useLibrary("all");
  if (!q.data || q.data.parts.length < 2) return null;
  const seen = new Set(
    (library.data?.items ?? []).filter((i) => i.status === "watched").map((i) => i.key),
  );
  const count = q.data.parts.filter((p) => seen.has(p.key)).length;
  return (
    <TitleRail
      title={q.data.name}
      items={q.data.parts}
      note={m.franchise_seen({ seen: count, total: q.data.parts.length })}
      action={
        <Link
          to="/collection/$id"
          params={{ id: String(q.data.id) }}
          className="inline-flex min-h-[var(--size-tap)] items-center rounded-full px-3 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          {m.rail_see_all()}
        </Link>
      }
    />
  );
}

const SCORE: Record<string, { label: () => string; show: (v: number) => string }> = {
  imdb: { label: () => "IMDb", show: (v) => `${v.toFixed(1)}/10` },
  tomatoes: { label: () => m.score_tomatoes(), show: (v) => `${Math.round(v)}%` },
  popcorn: { label: () => m.score_popcorn(), show: (v) => `${Math.round(v)}%` },
  metacritic: { label: () => "Metacritic", show: (v) => `${Math.round(v)}` },
  letterboxd: { label: () => "Letterboxd", show: (v) => `${v.toFixed(1)}/5` },
};

/**
 * Scores from elsewhere (IMDb, Rotten Tomatoes, Metacritic, Letterboxd) when the server has an
 * MDBList key, with TMDB's own score as the fallback. Each source is named next to its number.
 */
export function Scores({ view }: { view: TitleView }) {
  const list = view.ratings ?? [];
  const tmdb = view.voteAverage;
  if (list.length === 0 && !tmdb) return null;
  return (
    <div className="flex flex-col gap-1 pt-1">
      <h2 className="sr-only">{m.score_title()}</h2>
      <ul className="flex flex-wrap gap-2">
        {list.length > 0
          ? list.map((r) => {
              const s = SCORE[r.source];
              if (!s) return null;
              return (
                <li
                  key={r.source}
                  className="flex items-baseline gap-1.5 rounded-full bg-raised px-3 py-1"
                  aria-label={m.score_aria({ source: s.label(), score: s.show(r.value) })}
                >
                  <span className="t-label">{s.show(r.value)}</span>
                  <span className="t-micro text-ink-muted">{s.label()}</span>
                </li>
              );
            })
          : tmdb && (
              <li
                className="flex items-baseline gap-1.5 rounded-full bg-raised px-3 py-1"
                aria-label={m.score_aria({ source: "TMDB", score: `${tmdb.toFixed(1)}/10` })}
              >
                <span className="t-label">{tmdb.toFixed(1)}/10</span>
                <span className="t-micro text-ink-muted">TMDB</span>
              </li>
            )}
      </ul>
      {list.length > 0 && <p className="t-micro text-ink-muted">{m.score_via()}</p>}
    </div>
  );
}
