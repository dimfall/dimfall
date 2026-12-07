import { problemCode } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { type DiscoverArgs, useDiscover, useForYou, usePreferences } from "../tracking/queries.ts";
import { GenreTiles, NetworkTiles } from "./BrowseTiles.tsx";
import { KeyHint, useNeedsKey } from "./KeyHint.tsx";
import { TitleRail } from "./TitleRail.tsx";
import { TopTen } from "./TopTen.tsx";

/** What "See all" opens: the grid with these settings already chosen. */
export interface RailView {
  list: DiscoverArgs["list"];
  kind: DiscoverArgs["kind"];
  /** `mine` for all my services, or one provider ID. */
  where?: string;
  /** A genre to start with (from a genre on a title page or a genre tile). */
  genre?: number;
  /** A network (series) or studio (films), from its tile. */
  network?: { id: number; name: string };
  year?: number;
  minRating?: number;
  /** Original language, ISO 639-1. */
  lang?: string;
  /** Leave out what I have watched. */
  hideSeen?: boolean;
}

const RAIL_LENGTH = 20;

function Rail({
  title,
  args,
  view,
  onSeeAll,
}: {
  title: string;
  args: DiscoverArgs;
  view: RailView;
  onSeeAll: (v: RailView) => void;
}) {
  const q = useDiscover(args);
  const items = (q.data?.pages[0]?.items ?? []).slice(0, RAIL_LENGTH);
  // A rail that has nothing, or could not be loaded, stays out of the way; the page still works.
  if (q.isError || (q.data && items.length === 0)) return null;
  return (
    <TitleRail
      title={title}
      items={items}
      pending={q.isPending}
      action={
        <Button variant="quiet" onPress={() => onSeeAll(view)}>
          {m.rail_see_all()}
        </Button>
      }
    />
  );
}

/**
 * Discover's front page: the top ten series of the week, rails of what is trending,
 * popular, coming and best rated, tiles to browse by genre and by network or studio, and, when I
 * have chosen my services, what I can watch right now. "See all" or a tile opens a filterable grid.
 */
export function DiscoverRails({ onSeeAll }: { onSeeAll: (v: RailView) => void }) {
  const prefs = usePreferences();
  const rails = useForYou();
  const country = prefs.data?.country ?? undefined;
  const mine = prefs.data?.services ?? [];
  // Shares its cache with the trending rail. Without a usable key every rail would be empty, so
  // the page says why once instead of showing nothing.
  const probe = useDiscover({ list: "trending", kind: "all" });
  const needsKey = useNeedsKey("discover");
  if (problemCode(probe.error) === "tmdb_key_unusable") {
    return (
      <div className="flex flex-col gap-2">
        <ErrorState body={needsKey} onRetry={() => void probe.refetch()} />
        <KeyHint error={probe.error} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {country && mine.length > 0 && (
        <Rail
          title={m.rail_my_services()}
          args={{ list: "popular", kind: "all", provider: mine.join("|"), country }}
          view={{ list: "popular", kind: "all", where: "mine" }}
          onSeeAll={onSeeAll}
        />
      )}
      <TopTen />
      {rails.data?.map((r) => (
        <TitleRail
          key={r.because.key}
          title={m.rail_because({ title: r.because.title })}
          items={r.items}
        />
      ))}
      <Rail
        title={m.discover_trending()}
        args={{ list: "trending", kind: "all" }}
        view={{ list: "trending", kind: "all" }}
        onSeeAll={onSeeAll}
      />
      <Rail
        title={m.rail_popular_series()}
        args={{ list: "popular", kind: "tv" }}
        view={{ list: "popular", kind: "tv" }}
        onSeeAll={onSeeAll}
      />
      <Rail
        title={m.rail_popular_films()}
        args={{ list: "popular", kind: "movie" }}
        view={{ list: "popular", kind: "movie" }}
        onSeeAll={onSeeAll}
      />
      <GenreTiles onOpen={onSeeAll} />
      <Rail
        title={m.discover_upcoming()}
        args={{ list: "upcoming", kind: "all" }}
        view={{ list: "upcoming", kind: "all" }}
        onSeeAll={onSeeAll}
      />
      <Rail
        title={m.rail_anticipated()}
        args={{ list: "anticipated", kind: "all" }}
        view={{ list: "anticipated", kind: "all" }}
        onSeeAll={onSeeAll}
      />
      <NetworkTiles onOpen={onSeeAll} />
      <Rail
        title={m.rail_top_rated()}
        args={{ list: "top_rated", kind: "all" }}
        view={{ list: "top_rated", kind: "all" }}
        onSeeAll={onSeeAll}
      />
    </div>
  );
}
