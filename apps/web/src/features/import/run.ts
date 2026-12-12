import {
  type EpisodeAsk,
  episodeAnswerKey,
  type ImportEvent,
  type ImportList,
  type ImportOpinion,
  type ImportRating,
  type ImportResult,
  type ImportWant,
  importIdFor,
  knownMatches,
  type Lookup,
} from "@dimfall/core";

/** What the import needs from the server; the real one is in `serverApi`, tests pass their own. */
export interface ImportApi {
  addEvents(
    events: (ImportEvent & { source: string })[],
    /** Also mark them as played on my media servers (ADR 0007). */
    o?: { markOnServers?: boolean },
  ): Promise<{ created: string[]; existing: string[]; rejected: { id: string; code: string }[] }>;
  setRating(r: ImportRating): Promise<void>;
  /** Titles already in my library, whatever their status. */
  tracked(): Promise<Set<string>>;
  setWant(key: string): Promise<void>;
  /** Our own export only: a reaction or review, a status set by hand, and lists. */
  setOpinion?(o: ImportOpinion): Promise<void>;
  setStatus?(key: string, status: string): Promise<void>;
  /** The names of my own lists, so a second run makes no copies. */
  listNames?(): Promise<Set<string>>;
  createList?(l: ImportList): Promise<void>;
  /** TMDB titles for names, IMDb or TVDB IDs (40 at most at a time). */
  resolve(items: Lookup[]): Promise<{ ref: string; key: string | null }[]>;
  /** TMDB episode IDs of one series for an export's questions (1000 at most at a time). */
  episodes(titleKey: string, asks: EpisodeAsk[]): Promise<(number | null)[]>;
}

/** The stages of an import, in order. */
export type Phase = "viewings" | "ratings" | "watchlist" | "done";

/** How far an import has come, for the progress bar. */
export interface Progress {
  phase: Phase;
  done: number;
  total: number;
}

/** What an import did, shown when it is done. */
export interface Report {
  created: number;
  /** The IDs of the viewings this run added, so the whole import can be undone. */
  createdIds: string[];
  existing: number;
  /** By the server's reason code. */
  rejected: Record<string, number>;
  ratings: { done: number; failed: number };
  watchlist: { done: number; failed: number; alreadyThere: number };
  /** Reactions, reviews, statuses and lists from our own export. */
  extras: { done: number; failed: number };
  cancelled: boolean;
}

const BATCH = 500;
/** A batch of 500 can hold 500 new titles: 40 per round, so at most 13 rounds; some room on top. */
const MAX_PENDING_ROUNDS = 20;
const MATCH_BATCH = 40;
const EPISODE_BATCH = 1000;

const stopped = () => {
  const e = new Error("stopped");
  e.name = "AbortError";
  return e;
};

/**
 * Finds the TMDB title for every lookup, 40 at a time. What cannot be found is `null`. A batch the
 * server could not answer is left unmatched (a second run tries again); stopping keeps what was
 * found so far.
 */
export async function matchAll(
  lookups: Lookup[],
  api: ImportApi,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<Map<string, string | null>> {
  // A TMDB ID in the file is its own answer.
  const found = new Map<string, string | null>(knownMatches(lookups));
  const ask = lookups.filter((l) => !found.has(l.ref));
  for (let i = 0; i < ask.length; i += MATCH_BATCH) {
    if (signal.aborted) throw stopped();
    onProgress(found.size, lookups.length);
    const batch = ask.slice(i, i + MATCH_BATCH);
    try {
      for (const r of await api.resolve(batch)) found.set(r.ref, r.key);
    } catch {
      for (const l of batch) found.set(l.ref, null);
    }
  }
  onProgress(lookups.length, lookups.length);
  return found;
}

/**
 * The episodes of every matched series, a few series at a time. A series the server could not
 * answer leaves its viewings out (a second run tries again).
 */
export async function matchEpisodesAll(
  asks: Map<string, EpisodeAsk[]>,
  api: ImportApi,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<Map<string, number | null>> {
  const found = new Map<string, number | null>();
  const series = [...asks];
  let done = 0;
  onProgress(0, series.length);
  await inParallel(
    series,
    signal,
    async ([titleKey, list]) => {
      try {
        for (let i = 0; i < list.length; i += EPISODE_BATCH) {
          const part = list.slice(i, i + EPISODE_BATCH);
          const ids = await api.episodes(titleKey, part);
          part.forEach((a, j) => {
            found.set(episodeAnswerKey(titleKey, a), ids[j] ?? null);
          });
        }
        return true;
      } catch {
        return false;
      }
    },
    () => onProgress(++done, series.length),
  );
  if (signal.aborted) throw stopped();
  return found;
}
const PARALLEL = 4;

/** Runs `work` over `items` with a few at a time; stops taking new ones when cancelled. */
async function inParallel<T>(
  items: T[],
  signal: AbortSignal,
  work: (item: T) => Promise<boolean>,
  onStep: () => void,
): Promise<{ done: number; failed: number }> {
  let next = 0;
  let done = 0;
  let failed = 0;
  async function worker() {
    while (!signal.aborted) {
      const item = items[next++];
      if (item === undefined) return;
      if (await work(item)) done++;
      else failed++;
      onStep();
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  return { done, failed };
}

/**
 * Records a parsed export: viewings in batches (idempotent, so a second run adds nothing), then
 * ratings, then the watchlist for titles I do not have yet. It can be cancelled at any point and
 * run again; what was recorded stays.
 */
export async function runImport(
  parsed: ImportResult,
  source: string,
  api: ImportApi,
  signal: AbortSignal,
  onProgress: (p: Progress) => void,
  o: { markOnServers?: boolean; owner?: string | undefined } = {},
): Promise<Report> {
  const report: Report = {
    created: 0,
    createdIds: [],
    existing: 0,
    rejected: {},
    ratings: { done: 0, failed: 0 },
    watchlist: { done: 0, failed: 0, alreadyThere: 0 },
    extras: { done: 0, failed: 0 },
    cancelled: false,
  };

  const events = parsed.events;
  for (let i = 0; i < events.length && !signal.aborted; i += BATCH) {
    onProgress({ phase: "viewings", done: i, total: events.length });
    const batch = events.slice(i, i + BATCH).map((e) => ({
      ...e,
      id: o.owner ? importIdFor(o.owner, e.id, e.watchedAt) : e.id,
      // The ID earlier versions gave it, so an import made before keeps counting (ADR 0004).
      ...(o.owner ? { legacyId: e.id } : {}),
      source,
    }));
    try {
      // The server fetches a limited number of new titles per request and answers `title_pending`
      // for the rest: those are sent again, which is not a refusal.
      let todo = batch;
      for (let round = 0; todo.length > 0 && round < MAX_PENDING_ROUNDS; round++) {
        const r = await api.addEvents(todo, o.markOnServers ? { markOnServers: true } : undefined);
        report.created += r.created.length;
        report.createdIds.push(...r.created);
        report.existing += r.existing.length;
        const waiting = new Set<string>();
        for (const x of r.rejected) {
          if (x.code === "title_pending") waiting.add(x.id);
          else report.rejected[x.code] = (report.rejected[x.code] ?? 0) + 1;
        }
        todo = todo.filter((e) => waiting.has(e.id));
        if (todo.length > 0 && signal.aborted) break;
      }
      if (todo.length > 0) {
        report.rejected.title_pending = (report.rejected.title_pending ?? 0) + todo.length;
      }
    } catch {
      // A batch the server could not take (TMDB down): count it, go on, and a second run fills it in.
      report.rejected.batch_failed = (report.rejected.batch_failed ?? 0) + batch.length;
    }
  }
  onProgress({ phase: "viewings", done: events.length, total: events.length });

  let step = 0;
  report.ratings = await inParallel(
    parsed.ratings,
    signal,
    async (r) => {
      try {
        await api.setRating(r);
        return true;
      } catch {
        return false;
      }
    },
    () => onProgress({ phase: "ratings", done: ++step, total: parsed.ratings.length }),
  );

  if (!signal.aborted && parsed.watchlist.length > 0) {
    const have = await api.tracked().catch(() => new Set<string>());
    const want = [...new Map(parsed.watchlist.map((w) => [w.titleKey, w])).values()].filter(
      (w) => !have.has(w.titleKey),
    );
    report.watchlist.alreadyThere = parsed.watchlist.length - want.length;
    step = 0;
    const r = await inParallel(
      want as ImportWant[],
      signal,
      async (w) => {
        try {
          await api.setWant(w.titleKey);
          return true;
        } catch {
          return false;
        }
      },
      () => onProgress({ phase: "watchlist", done: ++step, total: want.length }),
    );
    report.watchlist.done = r.done;
    report.watchlist.failed = r.failed;
  }

  if (!signal.aborted) report.extras = await importExtras(parsed, api, signal);

  report.cancelled = signal.aborted;
  onProgress({ phase: "done", done: 1, total: 1 });
  return report;
}

/**
 * What only our own export carries: reactions and reviews (each with its own time, so a newer one
 * made here is never overwritten), statuses set by hand, and lists not here by that name yet.
 */
async function importExtras(parsed: ImportResult, api: ImportApi, signal: AbortSignal) {
  const tasks: (() => Promise<void>)[] = [];
  const { setOpinion, setStatus, listNames, createList } = api;
  if (setOpinion) for (const o of parsed.opinions ?? []) tasks.push(() => setOpinion(o));
  if (setStatus)
    for (const s of parsed.statuses ?? []) tasks.push(() => setStatus(s.titleKey, s.status));
  if (listNames && createList && parsed.lists?.length) {
    const have = await listNames().catch(() => null);
    if (have) {
      for (const l of parsed.lists) if (!have.has(l.name)) tasks.push(() => createList(l));
    }
  }
  return inParallel(
    tasks,
    signal,
    async (t) => {
      try {
        await t();
        return true;
      } catch {
        return false;
      }
    },
    () => {},
  );
}
