// Registers the catalog's periodic jobs on the job queue.

import { z } from "zod";
import type { Queue } from "../jobs/queue.ts";
import type { Airtimes } from "./airtimes.ts";
import type { Catalog } from "./catalog.ts";
import type { Tmdb } from "./tmdb.ts";

const HOUR = 3_600_000;
/** TMDB serves at most 500 pages per list. */
const MAX_CHANGE_PAGES = 500;

const changesSchema = z.object({
  results: z.array(z.object({ id: z.number() })),
  total_pages: z.number().default(1),
});

/** The next hour boundary after `now`, plus a small offset so instances do not line up. */
const nextHour = (now: number) => Math.floor(now / HOUR) * HOUR + HOUR + 7 * 60_000;

/**
 * Periodic catalog work (ADR 0005): every hour refresh what is due; once a day ask TMDB which
 * titles changed and pull the ones we hold forward.
 */
export function registerCatalogJobs(queue: Queue, catalog: Catalog, tmdb: Tmdb, now: () => number) {
  queue.register(
    "catalog.refresh",
    async () => {
      await catalog.refreshDue(200);
    },
    { next: nextHour },
  );
  queue.register(
    "catalog.changes",
    async () => {
      const start = new Date(now() - 26 * HOUR).toISOString().slice(0, 10);
      for (const kind of ["movie", "tv"] as const) {
        for (let page = 1; page <= MAX_CHANGE_PAGES; page++) {
          const r = await tmdb.get(`/${kind}/changes`, { start_date: start, page }, changesSchema);
          catalog.markChanged(
            kind,
            r.results.map((x) => x.id),
          );
          if (page >= r.total_pages) break;
        }
      }
    },
    { next: (t) => t + 24 * HOUR },
  );
  queue.enqueue("catalog.refresh", null, { key: "catalog.refresh", runAt: nextHour(now()) });
  queue.enqueue("catalog.changes", null, { key: "catalog.changes", runAt: now() + HOUR });
}

/** Every hour, the series whose air times are due (daily for matched ones, weekly otherwise). */
export function registerAirtimeJob(queue: Queue, airtimes: Airtimes, now: () => number) {
  queue.register(
    "airtimes.refresh",
    async () => {
      await airtimes.refreshDue(50);
    },
    { next: (t) => nextHour(t) + 13 * 60_000 },
  );
  queue.enqueue("airtimes.refresh", null, {
    key: "airtimes.refresh",
    runAt: now() + 5 * 60_000,
  });
}
