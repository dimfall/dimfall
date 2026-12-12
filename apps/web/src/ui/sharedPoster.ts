/**
 * The artwork that grows into the title page: the tapped title's poster (or, for a
 * banner without one, its wide image) and the title page's share one view-transition name, so the
 * browser morphs one into the other while the rest of the screen cross-fades. A name may be used
 * once per screen, so naming one takes it from every other first. Browsers without View
 * Transitions simply navigate.
 */
export const SHARED_POSTER = "title-poster";
export const SHARED_BACKDROP = "title-backdrop";

const named: Record<string, HTMLElement | null> = {};
/** The artwork handed to the title page that is opening, so it can show it while it loads. */
let handed: { key: string; poster?: string; backdrop?: string } | null = null;

function give(name: string, marker: string, el: HTMLElement | null | undefined) {
  const before = named[name];
  if (before && before !== el) before.style.viewTransitionName = "";
  for (const other of document.querySelectorAll<HTMLElement>(`[${marker}]`)) {
    if (other !== el) other.style.viewTransitionName = "none";
  }
  if (el) el.style.viewTransitionName = name;
  named[name] = el ?? null;
}

/** Gives the poster element the shared name, taking it from any other element. */
export function namePoster(el: HTMLElement | null | undefined): void {
  give(SHARED_POSTER, "data-shared-poster", el);
}

/** Gives the backdrop element the shared name, taking it from any other element. */
export function nameBackdrop(el: HTMLElement | null | undefined): void {
  give(SHARED_BACKDROP, "data-shared-backdrop", el);
}

/** The poster path handed over for this title, if a tap on it just opened its page. */
export function handedPoster(key: string): string | undefined {
  return handed?.key === key ? handed.poster : undefined;
}

/** The wide image handed over for this title (a tap on a banner). */
export function handedBackdrop(key: string): string | undefined {
  return handed?.key === key ? handed.backdrop : undefined;
}

const TITLE = /\/title\/([^/?#]+)/;

/**
 * Every link to a title page, wherever it is: the poster inside the link, or else the one in the
 * same row or card; a banner without a poster hands over its wide image instead. Runs in the
 * capture phase, before the router navigates.
 */
export function watchTitleLinks(root: Document = document): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const link = (e.target as Element | null)?.closest?.("a[href]");
    const match = link && TITLE.exec(link.getAttribute("href") ?? "");
    if (!link || !match?.[1]) return;
    const key = decodeURIComponent(match[1]);
    const scope = link.closest("li, article, section, [data-title-row]");
    const poster =
      link.querySelector<HTMLElement>("[data-poster]") ??
      scope?.querySelector<HTMLElement>("[data-poster]");
    if (poster && !poster.closest("[data-shared-poster]")) {
      namePoster(poster);
      nameBackdrop(null);
      const path = poster.dataset.posterPath;
      handed = path ? { key, poster: path } : null;
      return;
    }
    const backdrop = scope?.querySelector<HTMLElement>("[data-backdrop]");
    if (backdrop && !backdrop.closest("[data-shared-backdrop]")) {
      nameBackdrop(backdrop);
      namePoster(null);
      const path = backdrop.dataset.backdropPath;
      handed = path ? { key, backdrop: path } : null;
    }
  };
  root.addEventListener("click", onClick, true);
  return () => root.removeEventListener("click", onClick, true);
}
