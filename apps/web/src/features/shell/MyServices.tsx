import { Link } from "@tanstack/react-router";
import { useInstanceMode } from "../../app/instance.ts";
import { m } from "../../i18n.ts";
import { imageUrl } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useInstantSave } from "../settings/blocks.tsx";
import { usePreferences, useProviders, useSetPreferences } from "../tracking/queries.ts";

/**
 * "My services": the streaming services I have. Discover can then show only what I can
 * watch. The list follows my country, so that comes first.
 */
export function MyServices({ inSettings = false }: { inSettings?: boolean } = {}) {
  const publicInstance = useInstanceMode().data === "public";
  const prefs = usePreferences();
  const set = useSetPreferences();
  const save = useInstantSave();
  const country = prefs.data?.country;
  const providers = useProviders(country);
  const mine = prefs.data?.services ?? [];

  if (!country) {
    return <p className="t-body text-ink-muted">{m.services_need_country()}</p>;
  }
  if (providers.isPending) return <Skeleton className="h-24 w-full" />;
  if (providers.isError || !providers.data) {
    return <p className="t-secondary text-danger">{m.services_unavailable()}</p>;
  }
  const toggle = (id: number) => {
    const next = mine.includes(id) ? mine.filter((x) => x !== id) : [...mine, id];
    // Welcome is one step after another: no "Saved" on every tap there.
    if (inSettings) void save(next, mine, (services) => set.mutateAsync({ services }));
    else set.mutate({ services: next });
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="t-body text-ink-muted">{m.services_intro()}</p>
      {/* Plex is in the list as Plex's own streaming service; a home server is linked elsewhere. */}
      <p className="t-secondary text-ink-muted">
        {m.services_own_server()}{" "}
        {/* A server of your own is linked on its page; on the public service there is none. */}
        {inSettings && (
          <Link
            to="/settings/$page"
            params={{ page: publicInstance ? "import" : "my-servers" }}
            className="inline-flex min-h-[var(--size-tap)] items-center rounded-md t-label text-accent underline underline-offset-4 outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            {m.services_own_server_link()}
          </Link>
        )}
      </p>
      <ul className="flex flex-wrap gap-2" aria-label={m.services_title()}>
        {providers.data.map((p) => {
          const on = mine.includes(p.id);
          const logo = imageUrl(p.logoPath, "w92");
          return (
            <li key={p.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => toggle(p.id)}
                className={`flex min-h-[var(--size-tap)] items-center gap-2 rounded-full pl-2 pr-4 t-label outline-hidden focus-visible:outline-2 focus-visible:outline-accent ${
                  on ? "bg-accent text-on-accent" : "bg-raised text-ink hover:bg-raised-2"
                }`}
              >
                {logo ? (
                  <img src={logo} alt="" className="size-8 rounded-md" loading="lazy" />
                ) : (
                  <span aria-hidden="true" className="size-8 rounded-md bg-raised-2" />
                )}
                {p.name}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
