import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellPlus, BellRing, ExternalLink, Eye } from "lucide-react";
import { useState } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { FadeImg } from "../../ui/FadeImg.tsx";
import { imageUrl } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { TitleCard, useQuickAdd } from "../browse/TitleGrid.tsx";
import { TitleRail } from "../browse/TitleRail.tsx";
import { useLibrary } from "../tracking/queries.ts";

/**
 * Follow a person: a new film or series with them lands in my notifications. The
 * button shows the state at once and goes back when the server says no.
 */
function FollowButton({ id }: { id: number }) {
  const client = useQueryClient();
  const toast = useToast();
  const key = ["follow", id] as const;
  const q = useQuery({
    queryKey: key,
    queryFn: async () =>
      unwrap(await api.GET("/people/{id}/follow", { params: { path: { id } } })).following,
  });
  const [busy, setBusy] = useState(false);
  const following = q.data === true;

  async function toggle() {
    setBusy(true);
    client.setQueryData(key, !following);
    try {
      const params = { params: { path: { id } } };
      unwrap(
        following
          ? await api.DELETE("/people/{id}/follow", params)
          : await api.PUT("/people/{id}/follow", params),
      );
      void client.invalidateQueries({ queryKey: ["following"] });
    } catch (e) {
      client.setQueryData(key, following);
      toast.show({
        message: problemCode(e) === "too_many" ? m.follow_too_many() : m.follow_failed(),
      });
    } finally {
      setBusy(false);
    }
  }

  if (q.isPending) return null;
  return (
    <Button
      variant={following ? "secondary" : "primary"}
      isDisabled={busy}
      aria-pressed={following}
      onPress={() => void toggle()}
      className="self-start"
    >
      {following ? (
        <BellRing size={18} aria-hidden="true" />
      ) : (
        <BellPlus size={18} aria-hidden="true" />
      )}
      {following ? m.following() : m.follow()}
    </Button>
  );
}

/** A person with their credits. */
export const usePerson = (id: number) =>
  useQuery({
    queryKey: ["person", id],
    queryFn: async () => unwrap(await api.GET("/people/{id}", { params: { path: { id } } })),
    staleTime: 24 * 3_600_000,
  });

type Credit = NonNullable<ReturnType<typeof usePerson>["data"]>["credits"][number];

/**
 * One title of a filmography: the grid's card, with a "Seen" badge when I watched it and under the
 * title what they did in it (the character, the job, the episodes).
 */
function CreditCard({
  c,
  seen,
  quick,
}: {
  c: Credit;
  seen: boolean;
  quick: ReturnType<typeof useQuickAdd>;
}) {
  const role = [
    c.roles.slice(0, 2).join(", "),
    c.episodes ? m.count_episodes({ count: c.episodes }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <TitleCard
      item={c}
      quick={quick}
      meta={[c.year, role].filter(Boolean).join(" · ")}
      badge={
        seen ? (
          <span className="absolute bottom-1 left-1 inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 t-meta text-on-accent">
            <Eye size={12} strokeWidth={2.25} aria-hidden="true" />
            {m.person_seen_badge()}
          </span>
        ) : undefined
      }
    />
  );
}

type Filter = "all" | "tv" | "movie";
type Dept = "all" | "Acting" | "Other";

/** Age now, or at death. */
function age(birthday: string, until: string | null): number {
  const b = new Date(birthday);
  const e = until ? new Date(until) : new Date();
  let a = e.getFullYear() - b.getFullYear();
  if (e.getMonth() < b.getMonth() || (e.getMonth() === b.getMonth() && e.getDate() < b.getDate()))
    a--;
  return a;
}

/**
 * A person (Trakt's people pages): photo, the plain facts, the biography, what they
 * are known for, and everything they made, newest first, with filters.
 */
export function PersonPage({ id }: { id: number }) {
  const q = usePerson(id);
  const [kind, setKind] = useState<Filter>("all");
  const [dept, setDept] = useState<Dept>("all");
  const [bioOpen, setBioOpen] = useState(false);
  const library = useLibrary("all");
  const quick = useQuickAdd();
  // What I have watched something of: the "Seen" badges and "You've seen 12 of 48".
  const seenKeys = new Set(
    (library.data?.items ?? [])
      .filter((i) => i.watchedCount > 0 || i.status === "watched")
      .map((i) => i.key),
  );

  if (q.isPending) {
    return (
      <div role="status" aria-label={m.person_loading()} className="flex flex-col gap-6">
        <div className="flex items-end gap-4">
          <Skeleton className="size-32 rounded-full" />
          <Skeleton className="h-8 w-48" />
        </div>
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p className="t-body text-ink-muted">
          {problemCode(q.error) === "person_not_found"
            ? m.person_not_found()
            : m.discover_unreachable()}
        </p>
        <Button variant="secondary" onPress={() => void q.refetch()}>
          {m.try_again()}
        </Button>
      </div>
    );
  }

  const p = q.data;
  const photo = imageUrl(p.profilePath, "w342");
  const acts = p.credits.some((c) => c.departments.includes("Acting"));
  const other = p.credits.some((c) => c.departments.some((d) => d !== "Acting"));
  const credits = p.credits.filter(
    (c) =>
      (kind === "all" || c.kind === kind) &&
      (dept === "all" ||
        (dept === "Acting"
          ? c.departments.includes("Acting")
          : c.departments.some((d) => d !== "Acting"))),
  );
  const facts = [
    p.knownFor ? m.person_known_for({ what: p.knownFor }) : null,
    p.birthday
      ? p.deathday
        ? m.person_lived({
            born: formatDate(p.birthday),
            died: formatDate(p.deathday),
            age: age(p.birthday, p.deathday),
          })
        : m.person_born({ date: formatDate(p.birthday), age: age(p.birthday, null) })
      : null,
    p.placeOfBirth,
  ].filter(Boolean);
  const longBio = p.biography.length > 600;
  const seenCount = p.credits.filter((c) => seenKeys.has(c.key)).length;
  const share = p.credits.length ? seenCount / p.credits.length : 0;
  const wide = [...p.knownForTitles, ...p.credits].find((c) => c.backdropPath)?.backdropPath;
  const backdrop = imageUrl(wide, "w1280");

  return (
    <article className="flex flex-col gap-8">
      {/* A wide still of what they are known for, fading into the page behind the photo. */}
      <div
        aria-hidden="true"
        className={`relative -mx-5 -mt-6 overflow-hidden lg:mx-0 lg:mt-0 lg:rounded-xl ${backdrop ? "h-40 lg:h-64" : "h-6"}`}
      >
        {backdrop && (
          <FadeImg
            src={backdrop}
            alt=""
            shownClass="opacity-60"
            className="size-full object-cover"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-ground via-ground/40 to-transparent" />
      </div>
      <header
        className={`relative flex flex-col gap-4 sm:flex-row sm:items-end lg:px-6 ${backdrop ? "-mt-24 lg:-mt-32" : ""}`}
      >
        {photo ? (
          <img
            src={photo}
            alt=""
            className="size-32 flex-none rounded-full object-cover shadow-poster ring-4 ring-ground lg:size-40"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-32 flex-none items-center justify-center rounded-full bg-raised-2 t-large-title lg:size-40"
          >
            {p.name.charAt(0)}
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="t-large-title lg:t-display-hero break-words">{p.name}</h1>
          {facts.map((f) => (
            <p key={f} className="t-secondary text-ink-muted">
              {f}
            </p>
          ))}
          {p.imdbId && (
            <a
              href={`https://www.imdb.com/name/${encodeURIComponent(p.imdbId)}/`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[var(--size-tap)] items-center gap-1 self-start t-label text-ink underline underline-offset-4 outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
            >
              {m.facts_imdb()}
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
          {seenCount > 0 && (
            <div className="flex max-w-xs flex-col gap-1.5 pt-2">
              <p className="t-secondary">
                {m.person_seen({ seen: seenCount, total: p.credits.length })}
              </p>
              <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-track">
                <div
                  className="bar-x h-full w-full rounded-full bg-accent"
                  style={{ transform: `scaleX(${share})` }}
                />
              </div>
            </div>
          )}
          <div className="flex flex-col gap-1 pt-2">
            <FollowButton id={p.id} />
            <p className="t-meta text-ink-muted">{m.follow_hint()}</p>
          </div>
        </div>
      </header>

      {p.biography && (
        <section aria-label={m.person_biography()} className="flex max-w-[68ch] flex-col gap-2">
          <h2 className="t-section-title">{m.person_biography()}</h2>
          <p className={`t-body whitespace-pre-line ${longBio && !bioOpen ? "line-clamp-6" : ""}`}>
            {p.biography}
          </p>
          {longBio && (
            <div>
              <Button variant="quiet" onPress={() => setBioOpen((o) => !o)} className="-ml-4">
                {bioOpen ? m.person_less() : m.person_more()}
              </Button>
            </div>
          )}
        </section>
      )}

      {p.knownForTitles.length > 0 && (
        <TitleRail title={m.person_known_for_title()} items={p.knownForTitles} />
      )}

      <section aria-label={m.person_credits()} className="flex flex-col gap-4">
        <h2 className="t-section-title">
          {m.person_credits()}{" "}
          <span className="t-secondary text-ink-muted">{p.credits.length}</span>
        </h2>
        <div className="flex flex-wrap gap-3">
          <Segmented
            label={m.kind_type()}
            value={kind}
            onChange={setKind}
            options={[
              { value: "all", label: m.kind_all() },
              { value: "tv", label: m.kind_series() },
              { value: "movie", label: m.kind_films() },
            ]}
          />
          {acts && other && (
            <Segmented
              label={m.person_role_filter()}
              value={dept}
              onChange={setDept}
              options={[
                { value: "all", label: m.person_all_roles() },
                { value: "Acting", label: m.person_acting() },
                { value: "Other", label: m.person_behind_camera() },
              ]}
            />
          )}
        </div>
        {credits.length === 0 ? (
          <p className="t-body text-ink-muted">{m.discover_empty()}</p>
        ) : (
          <ul className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 lg:grid-cols-5 min-[72rem]:grid-cols-6 lg:gap-x-6 xl:grid-cols-7 2xl:grid-cols-9">
            {credits.map((c) => (
              <CreditCard key={c.key} c={c} seen={seenKeys.has(c.key)} quick={quick} />
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}
