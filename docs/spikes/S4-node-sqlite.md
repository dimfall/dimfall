# S4: `node:sqlite` + Drizzle under load

- Date: 2026-10-12
- Question (open questions): can `node:sqlite` with Drizzle carry
  a 20,000-event import while other users read, with one `app.db` holding many users? How do WAL,
  the backup API and `ATTACH` of `catalog.db` behave, and does it fit a 512 MB LXC?
- Unblocks: [ADR 0003](../adr/0003-sqlite-single-process.md)
- Script: [`s4/spike.mjs`](s4/spike.mjs) (`node --expose-gc s4/spike.mjs <empty dir>`, needs
  `drizzle-orm@rc`)

## Setup

Node 24.15.0, SQLite 3.51.3, Drizzle 1.0.0-rc.4. Measured on a Windows development machine;
The Linux numbers of the real server are below. WAL, `synchronous=NORMAL`,
`busy_timeout=5000`. Seeded `app.db` with 10,000 users and 1,000,000 watch events (64 MB), and
`catalog.db` with 2,000 shows and 200,000 episodes (10 MB).

## Results

| Test | Result |
| --- | --- |
| Seed 1 M events + 200 k episodes | 2.5 s |
| History query, `app.db` joined with the `ATTACH`ed `catalog.db`, 50 rows | p50 0.04 ms, p95 0.06 ms |
| Import 20,000 events in one transaction | 30–40 ms, blocks the event loop for that long |
| Same import in chunks of 1,000, yielding between chunks | 30 ms total; reads in between stay under 0.3 ms (p95) |
| Same import in a worker thread with its own connection | 30 ms; reads on the main thread unaffected (p95 0.4 ms) |
| `backup()` (online, `rate: 1000`) while writes continue | 1.1 s for 70 MB; integrity check ok; writes kept going |
| `VACUUM INTO` as alternative | 0.7–1.0 s, smaller file (65 MB) |
| WAL size after the imports | 4 MB; `wal_checkpoint(TRUNCATE)` 10 ms |
| Drizzle sync API (`.all()`) on `node:sqlite` | works; 50-row select 1.8 ms incl. first-query setup |

**Memory: the surprise.** Importing `drizzle-orm/sqlite-core` *unbundled* raises RSS by about 250 MB
(transient heap ~170 MB while loading its module graph; 5 MB after GC, but V8 keeps the pages).
With `--max-old-space-size=64` the process runs out of memory while loading; with 128 it finishes at
76 MB RSS. **Bundled with esbuild, the same Drizzle query runs at 36 MB RSS** (bundle 170 kB).
The stable Drizzle 0.45 shows the same effect (+188 MB), so this is not a release-candidate problem.

## Conclusions

1. **`node:sqlite` holds up.** Write and read speed are far beyond what one instance needs; the
   database is not the bottleneck of an import (matching against TMDB will be). The choice can be
   treated as resolved, with the driver swap to `better-sqlite3` kept as the fallback.
2. **Drizzle's `node:sqlite` driver exists only in Drizzle 1.0** (release candidate on 2026-10-12;
   `latest` is still 0.45 without it). We pin the 1.0 RC and move to 1.0 stable when it ships.
   Recorded as a risk: an RC can still change its API.
3. **The production server is bundled** (one ESM file, esbuild or rolldown) and runs with an
   explicit heap cap (`--max-old-space-size=192` as a starting value). Unbundled it does not fit
   the memory goal. Dev mode may stay unbundled.
4. **One writer, chunked.** Long writes (imports, catalog refresh) go in transactions of about
   1,000 rows with a yield between them, through the job loop. A worker thread is not needed for
   speed; keep it as an option if a job ever blocks longer than ~50 ms.
5. **Backups use `backup()` from `node:sqlite`.** It is online and consistent while writes go on.
   `VACUUM INTO` is the alternative when a compact file matters more (e.g. the export download).
6. **`ATTACH` works** for joins between `app.db` and `catalog.db` at negligible cost.
7. **One `app.db` for 10,000 users is fine** for the queries tested.

## Linux, the real server, 512 MB (2026-12-04)

The release image (bundled server, heap cap `--max-old-space-size=192` from its `NODE_OPTIONS`) in a
container limited to 512 MB without swap, on a GitHub runner. `scripts/memory-test.mjs` (CI job
`image`, results in the job summary) signs in, sends 19,800 viewings of 200 series through the API
in batches of 1,000 as the browser sends an import, then reads Up Next, statistics and a title page
40 times each. TMDB is a fake started by the script.

| Moment | RSS | Peak RSS | Container, page cache included |
| --- | ---: | ---: | ---: |
| Idle after start | 115 MB | 115 MB | 63 MB |
| Signed in | 119 MB | 150 MB | 66 MB |
| After the import (19 s) | 170 MB | 170 MB | 129 MB |
| After the reads | 213 MB | 218 MB | 173 MB |

**It fits.** Two runs gave the same peak (218 MB), under half the container's limit, and the
process is never killed; the job fails when the peak passes 300 MB.

**The answers were slower than in-process, and are now within budget.** The first two runs, over
HTTP in the container: Up Next p50 115–200 ms and p95 214–221 ms, statistics p50 120–195 ms and p95
159–242 ms, a title page 4–6 ms. Profiling in-process found the cause in the code, made worse by
the heap cap. Up Next read every episode and every viewing of the person twice per request, about
80,000 rows. Statistics and the diary made several objects per viewing, and under a 192 MB heap
that doubles their time through garbage collection (statistics 34 ms in-process without the cap,
63 ms with it). Up Next now reads only the season of each next episode and the episodes aired since
the last visit. Statistics turn viewings seen once straight into rows, and both name each local day
once. The diary reads only a page's events in full. After that, in the container (2026-12-05):

| Answer (40 requests) | p50 | p95 |
| --- | ---: | ---: |
| Up Next | 40 ms | 60 ms |
| Statistics | 85 ms | 112 ms |
| Diary | 143 ms | 163 ms |
| A title page | 6 ms | 12 ms |

The peak was 230 MB in that run (218 MB before), still under half the limit. In-process (`pnpm test:perf`, which now also holds the diary to 150 ms)
the p95 is about 17 ms for Up Next, 45 ms for statistics and 50 ms for the diary. The job reports
the container's times but does not judge them: a shared runner is too noisy for a hard limit.

## Open points

- None for memory or the budgeted answers. The diary, which is not in the budget, takes about
  160 ms (p95) in the container: it folds and sorts every viewing for its month summary, whatever
  page is asked for.
