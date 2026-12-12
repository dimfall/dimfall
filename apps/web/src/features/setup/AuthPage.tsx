import type { ReactNode } from "react";
import { m } from "../../i18n.ts";
import { Wordmark } from "../../ui/Logo.tsx";

/**
 * The frame of the pages before sign-in: the name and what it is for, then one column. The warm
 * glow of the app is already there, and on wider screens the form sits on a card; its parts rise
 * in, one after the other (motion tokens; still with reduced motion).
 */
export function AuthPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="app-glow flex min-h-dvh flex-col items-center bg-ground px-5 pb-12 pt-[max(4rem,12dvh)] text-ink">
      <main className="rise flex w-full max-w-[420px] flex-col gap-8">
        <div className="flex flex-col gap-2">
          <Wordmark className="t-large-title" />
          <p className="t-secondary text-ink-muted">{m.auth_tagline()}</p>
        </div>
        <div className="flex flex-col gap-6 sm:card-sheen sm:rounded-2xl sm:bg-surface-card sm:p-8 sm:shadow-float">
          <h1 className="t-section-title">{title}</h1>
          {children}
        </div>
      </main>
    </div>
  );
}

/** The look of a text link on the sign-in pages. */
export const linkClass =
  "inline-flex min-h-[var(--size-tap)] items-center t-label text-accent outline-hidden focus-visible:underline";
