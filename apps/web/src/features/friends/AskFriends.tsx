import { UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getLocale, m } from "../../i18n.ts";
import { lastFirst } from "./lastWith.ts";
import { useFriends } from "./queries.ts";

const pill =
  "inline-flex min-h-[var(--size-tap)] flex-none items-center gap-2 rounded-full px-1 t-label text-on-toast outline-hidden hover:opacity-80 focus-visible:outline-2 focus-visible:outline-accent";

/**
 * "Watched with" in the toast after marking. One quiet button; with more than one friend it opens
 * their names, beside the one I watched with last time. A press asks that friend at once, and the toast's Undo takes the request back.
 * Shows nothing without friends.
 */
export function AskFriends({
  titleKey,
  onAsk,
  onBusy,
}: {
  titleKey: string;
  onAsk: (friendId: string) => void;
  /** Called when the person starts choosing, so the toast stays long enough. */
  onBusy: () => void;
}) {
  const { first, friends } = lastFirst(titleKey, useFriends().data?.friends ?? []);
  // Who comes first is settled when the toast appears: asking someone must not reorder it.
  const [usual] = useState(first?.id);
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<string[]>([]);
  const names = useRef<HTMLFieldSetElement>(null);
  // The button that opened the names is gone, so the focus moves on to the first one.
  useEffect(() => {
    if (open) names.current?.querySelector("button")?.focus();
  }, [open]);

  const [only] = friends;
  if (!only) return null;
  const left = friends.filter((f) => !asked.includes(f.id));
  const ask = (id: string) => {
    setAsked((cur) => [...cur, id]);
    onAsk(id);
    onBusy();
  };
  const again = left.find((f) => f.id === (usual ?? first?.id) && asked.length === 0);
  const done = friends.filter((f) => asked.includes(f.id)).map((f) => f.name);

  return (
    <div className="flex flex-col">
      {done.length > 0 && (
        <p className="fade-in t-secondary px-1 py-2">
          {m.together_asked({ names: new Intl.ListFormat(getLocale()).format(done) })}
        </p>
      )}
      {friends.length === 1
        ? left.length > 0 && (
            <button type="button" className={`${pill} w-fit`} onClick={() => ask(only.id)}>
              <UserPlus size={18} aria-hidden="true" />
              {m.together_ask_one({ name: only.name })}
            </button>
          )
        : open
          ? left.length > 0 && (
              <fieldset
                ref={names}
                className="fade-in m-0 flex min-w-0 gap-5 overflow-x-auto border-0 p-0 [scrollbar-width:none]"
              >
                <legend className="sr-only">{m.together_with()}</legend>
                {left.map((f) => (
                  <button key={f.id} type="button" className={pill} onClick={() => ask(f.id)}>
                    {f.name}
                  </button>
                ))}
              </fieldset>
            )
          : left.length > 0 && (
              <div className="flex flex-wrap gap-x-5">
                {again && (
                  <button type="button" className={pill} onClick={() => ask(again.id)}>
                    <UserPlus size={18} aria-hidden="true" />
                    {m.together_ask_one({ name: again.name })}
                  </button>
                )}
                <button
                  type="button"
                  className={pill}
                  onClick={() => {
                    setOpen(true);
                    onBusy();
                  }}
                >
                  {again || done.length > 0 ? (
                    m.together_ask_other()
                  ) : (
                    <>
                      <UserPlus size={18} aria-hidden="true" />
                      {m.together_ask()}
                    </>
                  )}
                </button>
              </div>
            )}
    </div>
  );
}
