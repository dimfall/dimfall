import { useState } from "react";
import { Button } from "react-aria-components";
import { m } from "../../i18n.ts";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { imageUrl } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useBrandLogos, useGenreArt, useGenres } from "../tracking/queries.ts";
import type { RailView } from "./DiscoverRails.tsx";

/** The accent tints the tiles take in turn, so a wall of them does not look like one block. */
const TINTS = ["from-heat-4/45", "from-heat-3/45", "from-heat-2/50", "from-heat-1/60"];

const tile =
  "group relative flex min-h-24 w-full items-end overflow-hidden rounded-xl bg-surface-card p-3 text-left outline-hidden transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] pressed:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Browse by genre: a tile per genre for series or films, each opening the grid on that
 * genre.
 */
export function GenreTiles({ onOpen }: { onOpen: (v: RailView) => void }) {
  const [kind, setKind] = useState<"tv" | "movie">("tv");
  const genres = useGenres(kind);
  // Each tile shows its genre's most popular title, darkened so the name stays readable.
  const art = useGenreArt(kind).data ?? {};
  return (
    <section aria-label={m.discover_by_genre()} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="t-section-title">{m.discover_by_genre()}</h2>
        <Segmented
          label={m.kind_type()}
          value={kind}
          onChange={setKind}
          options={[
            { value: "tv", label: m.kind_series() },
            { value: "movie", label: m.kind_films() },
          ]}
        />
      </div>
      {genres.isPending ? (
        <Skeleton className="h-44 w-full rounded-xl" />
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {(genres.data ?? []).map((g, i) => (
            <li key={g.id}>
              <Button
                onPress={() => onOpen({ list: "popular", kind, genre: g.id })}
                className={tile}
              >
                {art[String(g.id)] && (
                  <FadeImg
                    src={imageUrl(art[String(g.id)], "w780") ?? ""}
                    alt=""
                    loading="lazy"
                    shownClass="opacity-50"
                    className="absolute inset-0 size-full object-cover transition-transform duration-[var(--duration-slow)] ease-[var(--ease-standard)] group-hover:scale-105"
                  />
                )}
                <span
                  aria-hidden="true"
                  className={`absolute inset-0 bg-gradient-to-br ${TINTS[i % TINTS.length]} to-transparent`}
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-surface-card to-transparent"
                />
                <span className="relative t-row-title">{g.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Well-known networks (series) and studios (films), by TMDB ID. A tile opens the grid with only
 * their titles; it shows the logo from TMDB on a light plate, the name when there is none.
 */
const NETWORKS: { id: number; name: string; kind: "tv" | "movie" }[] = [
  { id: 213, name: "Netflix", kind: "tv" },
  { id: 49, name: "HBO", kind: "tv" },
  { id: 2552, name: "Apple TV+", kind: "tv" },
  { id: 1024, name: "Prime Video", kind: "tv" },
  { id: 2739, name: "Disney+", kind: "tv" },
  { id: 4, name: "BBC One", kind: "tv" },
  { id: 174, name: "AMC", kind: "tv" },
  { id: 88, name: "FX", kind: "tv" },
  { id: 41077, name: "A24", kind: "movie" },
  { id: 3, name: "Pixar", kind: "movie" },
  { id: 10342, name: "Studio Ghibli", kind: "movie" },
  { id: 420, name: "Marvel Studios", kind: "movie" },
];

/** Browse by network or studio: a tile each, opening the grid. */
export function NetworkTiles({ onOpen }: { onOpen: (v: RailView) => void }) {
  const logos = useBrandLogos(NETWORKS.map((n) => `${n.kind}:${n.id}`)).data ?? {};
  return (
    <section aria-label={m.discover_by_network()} className="flex flex-col gap-3">
      <h2 className="t-section-title">{m.discover_by_network()}</h2>
      <ul className="-mx-5 -mt-1 -mb-1 flex gap-3 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
        {NETWORKS.map((n, i) => (
          <li key={`${n.kind}-${n.id}`} className="w-40 flex-none">
            <Button
              onPress={() =>
                onOpen({
                  list: "popular",
                  kind: n.kind,
                  network: { id: n.id, name: n.name },
                })
              }
              className={tile}
            >
              <span
                aria-hidden="true"
                className={`absolute inset-0 bg-gradient-to-tr ${TINTS[(i + 2) % TINTS.length]} to-transparent`}
              />
              <span className="relative flex flex-col gap-2">
                {logos[`${n.kind}:${n.id}`] ? (
                  <span className="flex h-9 items-center self-start rounded-md bg-ink px-2">
                    <img
                      src={`/api/images/w185${logos[`${n.kind}:${n.id}`]}`}
                      alt={n.name}
                      loading="lazy"
                      className="h-5 w-24 flex-none object-contain"
                    />
                  </span>
                ) : (
                  <span className="t-row-title">{n.name}</span>
                )}
                <span className="t-meta text-ink-muted">
                  {n.kind === "tv" ? m.kind_series() : m.kind_films()}
                </span>
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
