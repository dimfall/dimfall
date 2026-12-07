import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { NewList } from "./ListsPage.tsx";
import { useListMutations, useLists } from "./queries.ts";

/**
 * "Add to a list" on a title page: my lists with a check on the ones that hold this title (tap to
 * put it on or take it off), and a way to make a new list and put it there at once.
 */
export function AddToList({
  titleKey,
  title,
  isOpen,
  onOpenChange,
}: {
  titleKey: string;
  title: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const q = useLists(isOpen ? titleKey : undefined);
  const { add, removeItem } = useListMutations();
  const toast = useToast();

  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={m.lists_add_title({ title })}>
      {q.isPending && <Skeleton className="h-24 w-full" />}
      {q.data && q.data.length === 0 && (
        <p className="t-body text-ink-muted">{m.lists_add_none()}</p>
      )}
      {q.data && q.data.length > 0 && (
        <ul className="flex flex-col">
          {q.data
            .filter((l) => l.role !== "view")
            .map((l) => (
              <li key={l.id} className="border-b border-hairline last:border-b-0">
                <button
                  type="button"
                  aria-pressed={Boolean(l.contains)}
                  disabled={add.isPending || removeItem.isPending}
                  onClick={() => {
                    const action = l.contains ? removeItem : add;
                    action.mutate(
                      { id: l.id, titleKey },
                      {
                        onSuccess: () =>
                          toast.show({
                            message: l.contains
                              ? m.lists_removed_from({ list: l.name })
                              : m.lists_added_to({ list: l.name }),
                          }),
                        onError: () => toast.show({ message: m.link_error() }),
                      },
                    );
                  }}
                  className="flex min-h-[var(--size-tap)] w-full items-center justify-between gap-3 py-2 text-left outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="t-body truncate">{l.name}</span>
                    <span className="t-meta text-ink-muted">
                      {m.lists_count({ count: l.count })}
                    </span>
                  </span>
                  {l.contains && (
                    <Check size={20} className="flex-none text-accent" aria-hidden="true" />
                  )}
                </button>
              </li>
            ))}
        </ul>
      )}
      <NewList
        onMade={(id) =>
          add.mutate(
            { id, titleKey },
            { onSuccess: () => toast.show({ message: m.lists_added_new() }) },
          )
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/lists"
          onClick={() => onOpenChange(false)}
          className="t-label text-accent outline-hidden focus-visible:underline"
        >
          {m.lists_open_all()}
        </Link>
        <Button variant="quiet" onPress={() => onOpenChange(false)}>
          {m.lists_done()}
        </Button>
      </div>
    </Sheet>
  );
}
