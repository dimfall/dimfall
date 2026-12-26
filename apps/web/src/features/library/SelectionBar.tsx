// What can be done with the selected titles: mark, change the status, add to a list.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { mutationKeys } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import { todayIn } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { NewList } from "../lists/ListsPage.tsx";
import { useListMutations, useLists } from "../lists/queries.ts";
import type { StatusChange } from "../tracking/mutations.ts";
import type { Status } from "../tracking/queries.ts";
import { titleStateQuery } from "../tracking/queries.ts";
import { loadTitle, patchLibrary, useBatchMark } from "./marking.ts";
import {
  choiceValue,
  type Item,
  mayMark,
  type Planned,
  planTitle,
  statusChoices,
} from "./model.ts";

/** Above this many viewings a mark asks first. */
const ASK_ABOVE = 20;
/** How many titles are looked up at the same time. */
const AT_ONCE = 6;

/** "8 episodes and 2 films". */
export function whatOf(planned: Planned[]) {
  const episodes = planned.filter((p) => p.episodeId !== null).length;
  const films = planned.length - episodes;
  const first = episodes ? m.count_episodes({ count: episodes }) : "";
  const second = films ? m.count_films({ count: films }) : "";
  return first && second ? m.library_mark_both({ first, second }) : first || second;
}

/** The viewings marking these titles would add; null while still looking. */
function usePlan(items: Item[], timeZone: string | null) {
  const client = useQueryClient();
  const online = useOnline();
  const signature = items.map((i) => `${i.key}:${i.watchedCount}`).join();
  const latest = useRef(items);
  latest.current = items;
  const [result, setResult] = useState<{
    signature: string;
    planned: Planned[];
    missing: number;
  } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature stands for the items
  useEffect(() => {
    let stale = false;
    const todo = latest.current.filter(mayMark);
    const found: Planned[][] = todo.map(() => []);
    let missing = 0;
    let at = 0;
    const work = async () => {
      while (!stale && at < todo.length) {
        const n = at++;
        const item = todo[n] as Item;
        const loaded = await loadTitle(client, item);
        if (!loaded) missing += 1;
        else found[n] = planTitle(item, loaded.view, loaded.state, todayIn(timeZone));
      }
    };
    void Promise.all(Array.from({ length: AT_ONCE }, work)).then(() => {
      if (!stale) setResult({ signature, planned: found.flat(), missing });
    });
    return () => {
      stale = true;
    };
  }, [signature, timeZone, online, client]);

  return result?.signature === signature ? result : null;
}

type Choice = ReturnType<typeof statusChoices>[number];

const choiceLabels = (): Record<Choice, string> => ({
  unwant: m.library_status_unwant(),
  resume: m.library_status_resume(),
  pause: m.library_status_pause(),
  stop: m.library_status_stop(),
});

export function SelectionBar({
  items,
  timeZone,
  markSignal,
  onDone,
}: {
  items: Item[];
  timeZone: string | null;
  /** Goes up when M is pressed: the same as pressing the mark button. */
  markSignal: number;
  onDone: () => void;
}) {
  const plan = usePlan(items, timeZone);
  const batch = useBatchMark();
  const [sheet, setSheet] = useState<"confirm" | "status" | "list" | null>(null);
  const what = plan ? whatOf(plan.planned) : "";
  const count = plan?.planned.length ?? 0;

  const mark = () => {
    if (!plan || count === 0) return;
    batch(plan.planned, what);
    onDone();
  };
  const press = () => (count > ASK_ABOVE ? setSheet("confirm") : mark());

  const seen = useRef(markSignal);
  useEffect(() => {
    if (markSignal === seen.current || !plan) return;
    seen.current = markSignal;
    press();
  });

  return (
    <>
      <div
        role="toolbar"
        aria-label={m.library_selection()}
        data-selection-bar=""
        className="selection-bar fixed inset-x-0 bottom-[calc(var(--tabbar-height,0px)+var(--space-3))] z-30 mx-auto flex w-fit max-w-[calc(100%-var(--space-6))] flex-wrap items-center justify-center gap-2 rounded-2xl border border-hairline bg-surface-card p-2 shadow-float md:left-20 lg:bottom-6 lg:left-[var(--rail)]"
      >
        <span className="px-2 t-label">{m.library_selected({ count: items.length })}</span>
        <Button isDisabled={count === 0} onPress={press}>
          <Check size={18} strokeWidth={2.5} aria-hidden="true" />
          {!plan
            ? m.library_mark_counting()
            : count === 0
              ? m.library_mark_nothing()
              : m.library_mark_selected({ what })}
        </Button>
        <Button variant="quiet" isDisabled={items.length === 0} onPress={() => setSheet("status")}>
          {m.library_status_button()}
        </Button>
        <Button variant="quiet" isDisabled={items.length === 0} onPress={() => setSheet("list")}>
          {m.library_add_to_list()}
        </Button>
        <Button
          variant="quiet"
          aria-label={m.library_close_selection()}
          className="size-[var(--size-tap)] !px-0"
          onPress={onDone}
        >
          <X size={20} aria-hidden="true" />
        </Button>
        {plan && plan.missing > 0 && (
          <span className="w-full px-2 text-center t-meta text-ink-muted">
            {m.library_mark_unavailable({ count: plan.missing })}
          </span>
        )}
      </div>

      {sheet === "confirm" && (
        <Sheet
          isOpen
          onOpenChange={(o) => !o && setSheet(null)}
          title={m.library_mark_confirm_title({ what })}
        >
          <p className="t-body text-ink-muted">{m.library_mark_confirm_body()}</p>
          <div className="flex flex-wrap justify-end gap-3">
            <Button variant="quiet" onPress={() => setSheet(null)}>
              {m.cancel()}
            </Button>
            <Button
              onPress={() => {
                setSheet(null);
                mark();
              }}
            >
              {m.library_mark_confirm()}
            </Button>
          </div>
        </Sheet>
      )}
      {sheet === "status" && (
        <StatusSheet items={items} onClose={() => setSheet(null)} onDone={onDone} />
      )}
      {sheet === "list" && (
        <ListSheet items={items} onClose={() => setSheet(null)} onDone={onDone} />
      )}
    </>
  );
}

function StatusSheet({
  items,
  onClose,
  onDone,
}: {
  items: Item[];
  onClose: () => void;
  onDone: () => void;
}) {
  const client = useQueryClient();
  const online = useOnline();
  const toast = useToast();
  const set = useMutation<unknown, Error, StatusChange>({ mutationKey: mutationKeys.setStatus });
  const [busy, setBusy] = useState(false);
  const choices = (["pause", "stop", "resume", "unwant"] as const)
    .map((choice) => ({
      choice,
      titles: items.filter((i) => statusChoices(i.kind, i.status).includes(choice)),
    }))
    .filter((c) => c.titles.length > 0);

  // What was chosen by hand before, so Undo can put it back.
  const previous = async (i: Item): Promise<Status | null> => {
    const query = titleStateQuery(i.key);
    const state =
      client.getQueryData(query.queryKey) ??
      (online ? await client.fetchQuery(query).catch(() => undefined) : undefined);
    if (state) return (state.manualStatus ?? null) as Status | null;
    return i.status === "paused" || i.status === "want" ? i.status : null;
  };

  const apply = async (choice: Choice, titles: Item[]) => {
    setBusy(true);
    const before = await Promise.all(
      titles.map(async (i) => ({ key: i.key, status: await previous(i) })),
    );
    const value = choiceValue[choice];
    const restore = patchLibrary(
      client,
      new Map(value ? titles.map((t) => [t.key, (i: Item) => ({ ...i, status: value })]) : []),
    );
    for (const t of titles) set.mutate({ key: t.key, status: value });
    toast.show({
      message: m.library_status_changed({ count: titles.length }),
      actionLabel: m.undo(),
      onAction: () => {
        restore();
        for (const change of before) set.mutate(change);
      },
    });
    onClose();
    onDone();
  };

  return (
    <Sheet isOpen onOpenChange={(o) => !o && onClose()} title={m.library_status_change()}>
      {choices.length === 0 && <p className="t-body text-ink-muted">{m.library_status_none()}</p>}
      {choices.map((c) => (
        <Button
          key={c.choice}
          variant="secondary"
          isDisabled={busy}
          onPress={() => void apply(c.choice, c.titles)}
        >
          {m.library_status_choice({
            choice: choiceLabels()[c.choice],
            count: c.titles.length,
          })}
        </Button>
      ))}
    </Sheet>
  );
}

function ListSheet({
  items,
  onClose,
  onDone,
}: {
  items: Item[];
  onClose: () => void;
  onDone: () => void;
}) {
  const online = useOnline();
  const lists = useLists();
  const { add, removeItem } = useListMutations();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const addAll = async (id: string, name: string) => {
    setBusy(true);
    const added: string[] = [];
    try {
      // Only what was not on it yet is added, so Undo takes off exactly that.
      const list = unwrap(await api.GET("/lists/{id}", { params: { path: { id } } }));
      const there = new Set(list.items.map((i) => i.key as string));
      for (const item of items.filter((i) => !there.has(i.key))) {
        await add.mutateAsync({ id, titleKey: item.key });
        added.push(item.key);
      }
    } catch {
      toast.show({ message: m.link_error() });
      if (added.length === 0) return setBusy(false);
    }
    toast.show({
      message: m.library_list_added({ count: added.length, list: name }),
      ...(added.length
        ? {
            actionLabel: m.undo(),
            onAction: () => {
              for (const titleKey of added) removeItem.mutate({ id, titleKey });
            },
          }
        : {}),
    });
    onClose();
    onDone();
  };

  return (
    <Sheet isOpen onOpenChange={(o) => !o && onClose()} title={m.library_add_to_list()}>
      {!online && <p className="t-body text-ink-muted">{m.library_list_offline()}</p>}
      {online && (
        <>
          <ul className="flex flex-col gap-2">
            {(lists.data ?? [])
              .filter((l) => l.role !== "view")
              .map((l) => (
                <li key={l.id} className="flex flex-col">
                  <Button
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => void addAll(l.id, l.name)}
                  >
                    {l.name}
                  </Button>
                </li>
              ))}
          </ul>
          <NewList
            onMade={(id) => {
              void lists.refetch().then((r) => {
                void addAll(id, r.data?.find((l) => l.id === id)?.name ?? "");
              });
            }}
          />
        </>
      )}
    </Sheet>
  );
}
