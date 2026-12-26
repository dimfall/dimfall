// The title page's own sections: about, where to watch and the cast.
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { m } from "../../i18n.ts";
import { Collapsible } from "../../ui/Collapsible.tsx";
import type { TitleView } from "../tracking/types.ts";

const PROVIDER_TYPE = {
  flatrate: () => m.provider_flatrate(),
  free: () => m.provider_free(),
  ads: () => m.provider_ads(),
  rent: () => m.provider_rent(),
  buy: () => m.provider_buy(),
} as const;

/** `bare` leaves the overview out, where the page already shows it at the top. */
export function About({ view, bare = false }: { view: TitleView; bare?: boolean }) {
  return (
    <>
      {view.overview && !(bare && !view.tagline && view.genres.length === 0) && (
        <section aria-label={m.title_about()} className="flex max-w-[68ch] flex-col gap-2">
          <h2 className="t-section-title">{m.title_about()}</h2>
          {view.tagline && <p className="t-secondary italic text-ink-muted">{view.tagline}</p>}
          {!bare && <p className="t-body">{view.overview}</p>}
          {view.genres.length > 0 && (
            <ul aria-label={m.title_genres()} className="flex flex-wrap gap-x-2">
              {view.genres.map((g) => (
                <li key={g.id}>
                  <Link
                    to="/discover"
                    search={{ genre: g.id, kind: view.kind }}
                    className="group inline-flex min-h-[var(--size-tap)] items-center rounded-full outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span className="rounded-full bg-raised px-3 py-1.5 t-meta text-ink group-hover:bg-raised-2">
                      {g.name}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}

export function WhereToWatch({
  view,
  country,
  oneLine = false,
}: {
  view: TitleView;
  country: string | null;
  /** Scrolls sideways instead of wrapping, where height is short. */
  oneLine?: boolean;
}) {
  const providers = view.providers;
  // TMDB's watch page for this title in my country: JustWatch's links to each service are there.
  const watchPage = `https://www.themoviedb.org/${view.kind}/${view.key.split(":")[1]}/watch?locale=${country ?? ""}`;
  return (
    <>
      {!country ? (
        <p className="t-secondary text-ink-muted">{m.title_choose_country()}</p>
      ) : providers.length === 0 ? (
        <p className="t-secondary text-ink-muted">{m.title_not_listed()}</p>
      ) : (
        <ul
          className={`flex gap-2 ${oneLine ? "-m-1 min-w-0 overflow-x-auto p-1 *:flex-none" : "flex-wrap"}`}
        >
          {providers.map((p) => (
            <li key={`${p.id}-${p.type}`}>
              <a
                href={watchPage}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-raised py-1 pl-1 pr-3 t-secondary outline-hidden transition-transform duration-[var(--duration-instant)] hover:bg-raised-2 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {p.logoPath ? (
                  <img
                    src={`/api/images/w92${p.logoPath}`}
                    alt=""
                    className="size-8 rounded-full"
                  />
                ) : (
                  <span className="size-8 rounded-full bg-raised-2" />
                )}
                {p.name}
                <span className="t-meta text-ink-muted">{PROVIDER_TYPE[p.type]()}</span>
                <ExternalLink size={14} aria-hidden="true" className="text-ink-muted" />
                <span className="sr-only">{m.opens_new_tab()}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <p className="t-meta flex-none text-ink-muted">{m.title_justwatch()}</p>
    </>
  );
}

export function Cast({ view }: { view: TitleView }) {
  return (
    <>
      {view.cast.length > 0 && (
        <Collapsible title={m.title_cast()}>
          <ul className="-mx-5 -mt-1 -mb-1 flex gap-4 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
            {view.cast.map((c) => (
              <li key={c.personId} className="w-24 flex-none lg:w-28">
                <Link
                  to="/person/$id"
                  params={{ id: String(c.personId) }}
                  className="flex flex-col items-center gap-2 rounded-md text-center outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {c.profilePath ? (
                    <img
                      src={`/api/images/w185${c.profilePath}`}
                      alt=""
                      className="size-24 rounded-full object-cover lg:size-28"
                      loading="lazy"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="flex size-24 items-center justify-center rounded-full bg-raised-2 t-section-title lg:size-28"
                    >
                      {c.name.charAt(0)}
                    </span>
                  )}
                  <span className="t-meta line-clamp-2">{c.name}</span>
                  {c.character && (
                    <span className="t-micro line-clamp-2 text-ink-muted">{c.character}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Collapsible>
      )}
    </>
  );
}
