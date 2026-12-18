/**
 * After a screen change: the page title follows the screen's heading, and focus moves to that
 * heading so keyboard and screen-reader users start at the top of the new screen. Waits a moment
 * for lazy screens to draw their heading.
 */
export function announceScreen(productName: string, delay = 150): void {
  setTimeout(() => {
    const h1 = document.querySelector<HTMLElement>("main h1") ?? document.querySelector("h1");
    if (!h1) return;
    const text = h1.textContent?.trim();
    document.title = text ? `${text} · ${productName}` : productName;
    h1.tabIndex = -1;
    h1.focus({ preventScroll: true });
  }, delay);
}
