import { sql } from "drizzle-orm";
import type { Databases } from "./open.ts";
import { syncCounter } from "./schema/app.ts";

const next = sql`${syncCounter.value} + 1`;

/**
 * The next change sequence. Writes are synchronous on one connection (ADR 0003), so sequence
 * order is commit order: a sync cursor can never skip a row, whatever the clock does.
 */
export function nextSyncSeq(app: Databases["appDb"]): number {
  const row = app
    .insert(syncCounter)
    .values({ id: 1, value: 1 })
    .onConflictDoUpdate({ target: syncCounter.id, set: { value: next } })
    .returning({ value: syncCounter.value })
    .get();
  return row?.value ?? 1;
}
