/**
 * Bulk "mark played" in a media server (ADR 0007): a library marked in one go gets a
 * `LastPlayedDate` for every item, seconds apart, none of which is a viewing time. Pure.
 */

/** Items whose consecutive dates lie closer than this belong to one run. */
export const BULK_GAP_MS = 120_000;
/** A run needs this many items to be a bulk mark: nobody finishes three episodes two minutes apart. */
export const BULK_MIN_ITEMS = 3;

/**
 * The items that were marked in bulk: any run of `BULK_MIN_ITEMS` or more whose consecutive
 * dates are less than `BULK_GAP_MS` apart. Give only items whose date does not come from a
 * playback log (those dates are real and always win).
 */
export function bulkMarked(items: { id: string; lastPlayedAt: number | null }[]): Set<string> {
  const dated = items
    .filter((i): i is { id: string; lastPlayedAt: number } => i.lastPlayedAt !== null)
    .sort((a, b) => a.lastPlayedAt - b.lastPlayedAt || a.id.localeCompare(b.id));
  const out = new Set<string>();
  let run: string[] = [];
  let prev = Number.NaN;
  const close = () => {
    if (run.length >= BULK_MIN_ITEMS) for (const id of run) out.add(id);
    run = [];
  };
  for (const i of dated) {
    if (run.length > 0 && !(i.lastPlayedAt - prev < BULK_GAP_MS)) close();
    run.push(i.id);
    prev = i.lastPlayedAt;
  }
  close();
  return out;
}
