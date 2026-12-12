// Up Next's Now playing and Pick up where you left off, from the media servers.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { episodeCode } from "../../lib.ts";
import { Poster } from "../../ui/Poster.tsx";

type Item = NonNullable<ReturnType<typeof useNowWatching>["data"]>["items"][number];

/** Asked for once Up Next is there; the server keeps it a minute, so this does too. */
export const useNowWatching = () =>
  useQuery({
    queryKey: ["now-watching"],
    queryFn: async () => unwrap(await api.GET("/me/now-watching")),
    staleTime: 60_000,
    // Offline or a server that does not answer: the rows are simply not there.
    retry: false,
  });

function Rail({ label, items }: { label: string; items: Item[] }) {
  return (
    <section aria-label={label} className="flex flex-col gap-3">
      <h2 className="t-section-title">{label}</h2>
      {/* The padding gives the focus ring room: a scrolling row clips whatever leaves its box. */}
      <ul className="-mx-5 -mt-1 -mb-1 flex gap-3 overflow-x-auto px-5 pt-1 pb-3 lg:-mx-1 lg:px-1">
        {items.map((i) => {
          const code =
            i.season !== null && i.number !== null ? episodeCode(i.season, i.number) : null;
          return (
            <li key={`${i.titleKey}:${i.episodeId}:${i.playing}`} className="w-28 flex-none">
              <Link
                to="/title/$key"
                params={{ key: i.titleKey }}
                className="flex flex-col gap-2 rounded-md outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
              >
                {/* The link is named by the words under the poster, so what is read is what is seen. */}
                <span aria-hidden="true">
                  <Poster
                    path={i.posterPath}
                    title={i.title}
                    size="grid"
                    {...(i.progress !== null ? { progress: i.progress } : {})}
                  />
                </span>
                <span className="flex flex-col">
                  <span className="t-row-title line-clamp-2 break-words">{i.title}</span>{" "}
                  <span className="t-meta text-ink-muted line-clamp-1">
                    {code ? `${code} · ${i.server}` : i.server}
                  </span>
                  {i.progress !== null && (
                    <>
                      {" "}
                      <span className="sr-only">
                        {m.now_progress({ percent: Math.round(i.progress * 100) })}
                      </span>
                    </>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Now playing and Pick up where you left off (phase 5): from the media servers this person
 * is linked to, with where playback stands. Without a linked server both rows are simply absent.
 */
export function NowWatching() {
  const q = useNowWatching();
  const items = q.data?.items ?? [];
  const playing = items.filter((i) => i.playing);
  const resume = items.filter((i) => !i.playing);
  if (items.length === 0) return null;
  return (
    <>
      {playing.length > 0 && <Rail label={m.now_playing()} items={playing} />}
      {resume.length > 0 && <Rail label={m.now_resume()} items={resume} />}
    </>
  );
}
