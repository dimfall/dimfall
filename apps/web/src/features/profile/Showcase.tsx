// The showcase of favourite films and series on the profile, and following people.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Pencil, Plus, User } from "lucide-react";
import { useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { imageUrl, Poster } from "../../ui/Poster.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useLibrary, usePreferences, useSetPreferences } from "../tracking/queries.ts";

const SLOTS = 4;
const focus = "outline-hidden focus-visible:outline-2 focus-visible:outline-accent";
type Picks = { movies: string[]; series: string[] };
type Item = { key: string; kind: "movie" | "tv"; title: string; posterPath: string | null };

/** Titles I have seen something of: what a favourite can be picked from. */
function useSeen() {
  const library = useLibrary("all");
  const items: Item[] = (library.data?.items ?? []).filter(
    (i) => i.watchedCount > 0 || i.status === "watched",
  );
  return { items, byKey: new Map(items.map((i) => [i.key, i])) };
}

function Row({ label, keys, byKey }: { label: string; keys: string[]; byKey: Map<string, Item> }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="t-label text-ink-muted">{label}</h3>
      <ol className="grid grid-cols-4 gap-3">
        {Array.from({ length: SLOTS }, (_, i) => {
          const it = keys[i] ? byKey.get(keys[i] as string) : undefined;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the four places are fixed
            <li key={i} className="min-w-0">
              {it ? (
                <Link
                  to="/title/$key"
                  params={{ key: it.key }}
                  className={`flex flex-col gap-1 rounded-md ${focus}`}
                >
                  <Poster path={it.posterPath} title={it.title} size="grid" />
                </Link>
              ) : (
                <span
                  aria-hidden="true"
                  className="block rounded-md border border-dashed border-hairline"
                  style={{ aspectRatio: "2 / 3" }}
                />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Picking: tap a poster to add it (up to four) or take it off; the order is the tapping order. */
function Picker({ picks, onDone }: { picks: Picks; onDone: (p: Picks) => void }) {
  const { items } = useSeen();
  const [kind, setKind] = useState<"movie" | "tv">("movie");
  const [chosen, setChosen] = useState<Picks>(picks);
  const [q, setQ] = useState("");
  const [full, setFull] = useState(false);
  const list = kind === "movie" ? chosen.movies : chosen.series;
  const shown = items
    .filter((i) => i.kind === kind)
    .filter((i) => !q.trim() || i.title.toLowerCase().includes(q.trim().toLowerCase()));

  const toggle = (key: string) => {
    const next = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
    if (next.length > SLOTS) {
      setFull(true);
      return;
    }
    setFull(false);
    setChosen(kind === "movie" ? { ...chosen, movies: next } : { ...chosen, series: next });
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="t-secondary text-ink-muted">{m.showcase_hint()}</p>
      <Segmented
        label={m.showcase_title()}
        value={kind}
        onChange={(k) => {
          setKind(k);
          setFull(false);
        }}
        options={[
          { value: "movie", label: `${m.showcase_films()} ${chosen.movies.length}/${SLOTS}` },
          { value: "tv", label: `${m.showcase_series()} ${chosen.series.length}/${SLOTS}` },
        ]}
      />
      <TextField label={m.showcase_search()} value={q} onChange={setQ} type="search" />
      {full && (
        <p role="status" className="t-secondary text-accent">
          {m.showcase_full()}
        </p>
      )}
      <ul className="grid max-h-[46dvh] grid-cols-3 gap-3 overflow-y-auto pr-1 sm:grid-cols-4">
        {shown.map((it) => {
          const at = list.indexOf(it.key);
          return (
            <li key={it.key}>
              <button
                type="button"
                aria-pressed={at >= 0}
                aria-label={it.title}
                onClick={() => toggle(it.key)}
                className={`relative block w-full rounded-md ${focus}`}
              >
                <Poster path={it.posterPath} title={it.title} size="grid" />
                {at >= 0 && (
                  <span className="absolute inset-0 flex items-start justify-end rounded-md p-1 ring-2 ring-accent ring-inset">
                    <span className="flex size-7 items-center justify-center rounded-full bg-accent t-label text-on-accent">
                      {at + 1}
                    </span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <Button onPress={() => onDone(chosen)}>{m.showcase_done()}</Button>
    </div>
  );
}

/**
 * The showcase: four favourite films and four favourite series, on my
 * profile and on my public profile. Picked from what I watched.
 */
export function Showcase() {
  const prefs = usePreferences();
  const set = useSetPreferences();
  const toast = useToast();
  const { byKey } = useSeen();
  const [editing, setEditing] = useState(false);
  const picks: Picks = prefs.data?.showcase ?? { movies: [], series: [] };
  const empty = picks.movies.length + picks.series.length === 0;

  return (
    <section aria-label={m.showcase_title()} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="t-section-title">{m.showcase_title()}</h2>
        {!empty && (
          <Button variant="quiet" onPress={() => setEditing(true)}>
            <Pencil size={16} aria-hidden="true" />
            {m.showcase_edit()}
          </Button>
        )}
      </div>
      {empty ? (
        <div className="flex flex-col items-start gap-3 rounded-xl bg-surface-card p-4">
          <p className="t-body max-w-[52ch] text-ink-muted">{m.showcase_empty()}</p>
          <Button variant="secondary" onPress={() => setEditing(true)}>
            <Plus size={18} aria-hidden="true" />
            {m.showcase_pick()}
          </Button>
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          <Row label={m.showcase_films()} keys={picks.movies} byKey={byKey} />
          <Row label={m.showcase_series()} keys={picks.series} byKey={byKey} />
        </div>
      )}
      <Sheet isOpen={editing} onOpenChange={setEditing} title={m.showcase_title()}>
        <Picker
          picks={picks}
          onDone={(showcase) => {
            setEditing(false);
            set.mutate(
              { showcase },
              { onSuccess: () => toast.show({ message: m.showcase_saved() }) },
            );
          }}
        />
      </Sheet>
    </section>
  );
}

/** The people I follow. */
export const useFollowing = () =>
  useQuery({
    queryKey: ["following"],
    queryFn: async () => unwrap(await api.GET("/me/following")),
    staleTime: 5 * 60_000,
  });

/** The people I follow, as faces that open their page; nothing when I follow nobody. */
export function Following() {
  const q = useFollowing();
  const people = q.data?.people ?? [];
  if (people.length === 0) return null;
  return (
    <section aria-label={m.profile_following()} className="flex flex-col gap-3">
      <h2 className="t-section-title">{m.profile_following()}</h2>
      <ul className="-mx-5 -mt-1 -mb-1 flex gap-4 overflow-x-auto px-5 pt-1 pb-2 [scrollbar-width:none] lg:-mx-1 lg:px-1">
        {people.map((p) => {
          const src = imageUrl(p.profilePath, "w185");
          return (
            <li key={p.id} className="w-20 flex-none">
              <Link
                to="/person/$id"
                params={{ id: String(p.id) }}
                className={`flex flex-col items-center gap-2 rounded-lg ${focus}`}
              >
                <span className="flex size-16 items-center justify-center overflow-hidden rounded-full bg-raised text-ink-muted">
                  {src ? (
                    <img src={src} alt="" loading="lazy" className="size-full object-cover" />
                  ) : (
                    <User size={22} aria-hidden="true" />
                  )}
                </span>
                <span className="t-meta line-clamp-2 text-center">{p.name}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
