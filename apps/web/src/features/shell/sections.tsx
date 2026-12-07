import { useEffect, useState } from "react";
import { prefersReducedMotion } from "../../platform/index.ts";

/** One long page; a menu jumps to its sections. */
export function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block: "start",
  });
}

/**
 * Which section is being read: the menu marks it (a scroll spy). The section that crosses a line a
 * third down the screen counts.
 */
export function useActiveSection(ready: boolean) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!ready || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(e.target.id);
      },
      { rootMargin: "-30% 0px -65% 0px" },
    );
    for (const s of document.querySelectorAll("main section[id]")) io.observe(s);
    return () => io.disconnect();
  }, [ready]);
  return active;
}

/** The section menu of Settings and Manage: a sticky column on desktop, a chip row on a phone. */
export function SectionMenu({
  label,
  sections,
  active,
}: {
  label: string;
  sections: { id: string; label: string }[];
  active: string | null;
}) {
  return (
    <nav
      aria-label={label}
      className="-mx-5 flex gap-1 overflow-x-auto px-5 [scrollbar-width:none] lg:sticky lg:top-24 lg:mx-0 lg:flex-col lg:self-start lg:px-0"
    >
      {sections.map((x) => (
        <button
          key={x.id}
          type="button"
          onClick={() => scrollToSection(x.id)}
          aria-current={active === x.id ? "location" : undefined}
          title={x.label}
          className={`flex min-h-[var(--size-tap)] flex-none items-center rounded-lg px-3 t-label whitespace-nowrap outline-hidden transition-colors duration-[var(--duration-fast)] hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent lg:whitespace-normal ${active === x.id ? "bg-raised text-ink" : "text-ink-muted"}`}
        >
          {x.label}
        </button>
      ))}
    </nav>
  );
}

/** A section of Settings or Manage: its title and a card. */
export function SectionCard({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-label={title} className="flex scroll-mt-24 flex-col gap-4">
      <h2 className="t-section-title">{title}</h2>
      <div className="flex flex-col gap-6 card-sheen rounded-2xl bg-surface-card p-5 lg:p-6">
        {children}
      </div>
    </section>
  );
}
