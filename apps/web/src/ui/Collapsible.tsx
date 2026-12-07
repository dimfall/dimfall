import { ChevronDown } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

/**
 * A page section whose heading folds it away (the title page, like Trakt): the heading is the
 * button, the state is announced, and the content is removed while it is closed.
 */
export function Collapsible({
  title,
  children,
  defaultOpen = true,
  className = "",
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section aria-label={title} className={`flex flex-col gap-3 ${className}`}>
      <h2 className="t-section-title">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="-mx-2 flex min-h-[var(--size-tap)] items-center gap-2 rounded-md px-2 text-left outline-hidden hover:text-ink-muted focus-visible:outline-2 focus-visible:outline-accent"
        >
          {title}
          <ChevronDown
            size={20}
            aria-hidden="true"
            className={`flex-none text-ink-muted transition-transform duration-[var(--duration-fast)] ${open ? "" : "-rotate-90"}`}
          />
        </button>
      </h2>
      {open && (
        <div id={id} className="open-in flex flex-col gap-3">
          {children}
        </div>
      )}
    </section>
  );
}
