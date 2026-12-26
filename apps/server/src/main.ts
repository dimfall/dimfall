import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TitleKey } from "@dimfall/core";
import { createAccounts } from "./account/account.ts";
import { createAvatars } from "./account/avatars.ts";
import { createAdmin } from "./admin/admin.ts";
import { createSystem } from "./admin/system.ts";
import { createUpdateCheck } from "./admin/updates.ts";
import { createAuthService } from "./auth/service.ts";
import { createSwitching } from "./auth/switching.ts";
import { pruneBackups, runBackup } from "./backup/backup.ts";
import { createBackups, NIGHTLY_JOB, safeRetention } from "./backup/service.ts";
import { createAirtimes } from "./catalog/airtimes.ts";
import { createBrowse } from "./catalog/browse.ts";
import { createCatalog } from "./catalog/catalog.ts";
import { tmdbCredential } from "./catalog/credential.ts";
import { createImageCache } from "./catalog/images.ts";
import { registerAirtimeJob, registerCatalogJobs } from "./catalog/jobs.ts";
import { createMetadataKey } from "./catalog/metadata-key.ts";
import { createPeople } from "./catalog/people.ts";
import { createRatings } from "./catalog/ratings.ts";
import { createTmdb } from "./catalog/tmdb.ts";
import { createTvmaze } from "./catalog/tvmaze.ts";
import type { Config } from "./config.ts";
import { acquireServerLock } from "./data-lock.ts";
import { migrateAll } from "./db/migrate.ts";
import { APP_DB, openDatabases } from "./db/open.ts";
import type { outgoing } from "./http/outgoing.ts";
import { createArr } from "./integrations/arr.ts";
import { createJellyfinPlugin } from "./integrations/jellyfin-plugin.ts";
import { createMediaServers } from "./integrations/mediaservers.ts";
import { createQueue, RescheduleJob } from "./jobs/queue.ts";
import { createMailer, type Mailer } from "./mail/mailer.ts";
import { createChannels } from "./notifications/channels.ts";
import { createNotifications } from "./notifications/notifications.ts";
import { createServerNews } from "./notifications/server-news.ts";
import { ensureSecretKey } from "./secret-key.ts";
import { getSetting } from "./settings.ts";
import { createComments } from "./social/comments.ts";
import { createLinks } from "./social/links.ts";
import { createSocial } from "./social/social.ts";
import { createCalendar } from "./tracking/calendar.ts";
import { createDiary } from "./tracking/diary.ts";
import { createFollows } from "./tracking/follows.ts";
import { createForYou } from "./tracking/foryou.ts";
import { createLists } from "./tracking/lists.ts";
import { createMyServer } from "./tracking/my-server.ts";
import { createStats } from "./tracking/stats.ts";
import { createTracking, type Tracking, type ViewingChange } from "./tracking/tracking.ts";
import { SERVER_VERSION } from "./version.ts";

/**
 * `migrations/` sits next to the bundled server in a release, and one level above `src/` in the
 * source tree. The first that exists wins.
 */
export function findMigrationsDir(base: string | URL = import.meta.url): string {
  const candidates = ["./migrations/", "../migrations/"].map((p) =>
    fileURLToPath(new URL(p, base)),
  );
  const found = candidates.find((c) => existsSync(join(c, "app")));
  if (!found) throw new Error(`No migrations folder found (looked in ${candidates.join(", ")})`);
  return found;
}

/** Test hooks for `start`; production uses the defaults. */
export interface StartOptions {
  migrationsDir?: string;
  /** Tests: where account e-mails go instead of SMTP. */
  mailer?: Mailer | null;
  /** Tests: how ntfy and webhook messages leave, instead of the network. */
  channelSend?: typeof outgoing;
  /** Tests: how long a media server's webhook call waits before its poll. */
  mediaHookDelayMs?: number;
  /** Tests: the fetch push messages go through. */
  pushFetch?: typeof fetch;
  /** Tests: how the update check reaches GitHub, and the version and repository it assumes. */
  updates?: { send?: typeof outgoing; version?: string; repository?: string };
  now?: () => number;
  log?: (line: string) => void;
}

/**
 * What is written back to media servers: marks the person made (and viewings together with a
 * friend they approved). Never imports or viewings that came from a server (ADR 0007).
 */
const WRITE_BACK_SOURCES = new Set(["manual", "together"]);
/** A mark and its quick undo within this time are one write, or none. */
const WRITE_BACK_DELAY_MS = 5_000;
/** The write back jobs of an import are this far apart. */
const IMPORT_SPACING_MS = 500;

/**
 * Start-up order: data dir and its lock, key, databases, migrations (with pre-update backup),
 * job loop.
 */
export async function start(config: Config, opts: StartOptions = {}) {
  const now = opts.now ?? Date.now;
  const migrationsDir = opts.migrationsDir ?? findMigrationsDir();
  mkdirSync(config.DATA_DIR, { recursive: true, mode: 0o700 });
  // Tells the restore command that the server runs; refuses to start while a restore runs.
  const lock = acquireServerLock(config.DATA_DIR);
  const fresh = !existsSync(join(config.DATA_DIR, APP_DB));
  const dbs = openDatabases(config.DATA_DIR);
  let secretKey: Buffer;
  try {
    secretKey = ensureSecretKey(config.DATA_DIR, { fresh });
  } catch (e) {
    dbs.close();
    lock.release();
    throw e;
  }
  const startedAt = now();
  pruneBackups(config.DATA_DIR, safeRetention(dbs));

  const applied = await migrateAll(
    [
      { client: dbs.catalog, db: dbs.catalogDb, folder: join(migrationsDir, "catalog") },
      { client: dbs.app, db: dbs.appDb, folder: join(migrationsDir, "app") },
    ],
    async () => {
      await runBackup(dbs, config.DATA_DIR, "pre-update", now());
      pruneBackups(config.DATA_DIR, safeRetention(dbs));
    },
  );

  const mailer = opts.mailer === undefined ? createMailer(config) : opts.mailer;
  if (config.MODE === "public" && !mailer) {
    (opts.log ?? console.log)(
      "No SMTP_URL: the public instance takes no sign-ups until e-mail is set up.",
    );
  }
  const authService = createAuthService({
    config,
    dbs,
    secretKey,
    now,
    mailer,
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.channelSend ? { send: opts.channelSend } : {}),
  });
  authService.issueSetupCodeIfNeeded();

  const queue = createQueue(dbs.catalogDb, { now });
  // The scheduled backup at the hour the admin chose (engineering §2); "Run backup now" goes
  // through the same service, so only one backup runs at a time.
  const backups = createBackups({
    dbs,
    dataDir: config.DATA_DIR,
    now,
    ...(opts.log ? { log: opts.log } : {}),
  });
  queue.register(
    NIGHTLY_JOB,
    async () => {
      await backups.run("nightly");
    },
    { next: (t) => backups.nextScheduled(t) },
  );
  queue.enqueue(NIGHTLY_JOB, null, { key: NIGHTLY_JOB, runAt: backups.nextScheduled(now()) });

  // The catalog and tracking refer to each other; this breaks the cycle at start-up.
  const late: { tracking?: Tracking } = {};
  const tmdb = createTmdb({
    credential: () => tmdbCredential(dbs.appDb, config, secretKey).value,
    now,
    ...(config.TMDB_API_BASE ? { baseUrl: config.TMDB_API_BASE } : {}),
  });
  const metadataKey = createMetadataKey({ db: dbs.appDb, config, secretKey });
  /** Titles on a media server that nobody tracks: the catalog keeps them fresh only slowly. */
  const libraryOnly = () =>
    new Set(
      (
        dbs.app
          .prepare(
            "SELECT DISTINCT title_key AS k FROM media_index_items i WHERE title_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM user_titles u WHERE u.title_key = i.title_key AND u.deleted_at IS NULL)",
          )
          .all() as { k: string }[]
      ).map((r) => r.k),
    );
  const catalog = createCatalog({
    libraryOnly,
    db: dbs.catalogDb,
    tmdb,
    now,
    languages: () => getSetting<string[]>(dbs.appDb, "metadataLanguages") ?? ["en-US"],
    // New episodes change Up Next and statuses for everyone following the title.
    onUpdated: (key) => {
      // A failure here must not fail the catalog refresh; the hourly sweep catches up.
      try {
        late.tracking?.recomputeForTitle(key);
      } catch (e) {
        (opts.log ?? console.error)(
          `Recompute after refresh of ${key} failed: ${(e as Error).message}`,
        );
      }
    },
  });
  // Write back (ADR 0007, ADR 0008): set once the media servers exist, below.
  let onViewingChange: ((userId: string, changes: ViewingChange[]) => void) | null = null;
  const tracking = createTracking({
    dbs,
    catalog,
    now,
    // A new time zone or "stopped after" changes every title of one person: one keyed job per
    // person, so repeated changes coalesce.
    queueRebuild: (userId) =>
      queue.enqueue(
        "tracking.rebuild",
        { userId },
        { key: `tracking.rebuild:${userId}`, user: userId, replaceFailed: true },
      ),
    // A write is committed before this runs; queueing write back must never undo the answer.
    onChange: (userId, changes) => {
      try {
        onViewingChange?.(userId, changes);
      } catch (e) {
        (opts.log ?? console.error)(`Queueing write back failed: ${(e as Error).message}`);
      }
    },
  });
  late.tracking = tracking;
  const calendar = createCalendar({ dbs, tracking, languages: catalog.languages, now });
  const diary = createDiary({ dbs, tracking, languages: catalog.languages });
  const stats = createStats({ dbs, tracking, languages: catalog.languages });
  const links = createLinks({ dbs, stats, languages: catalog.languages, now });
  const avatars = createAvatars({ dbs, dataDir: config.DATA_DIR, now });
  const switching = createSwitching({ dbs, authService, now });
  const social = createSocial({ dbs, config, tracking, now, languages: catalog.languages });
  const comments = createComments({
    dbs,
    social,
    config,
    languages: catalog.languages,
    now,
    mailer,
    ...(opts.log ? { log: opts.log } : {}),
  });
  const lists = createLists({ dbs, catalog, languages: catalog.languages, now, social });
  const channels = createChannels({
    dbs,
    config,
    secretKey,
    mailer,
    now,
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.channelSend ? { send: opts.channelSend } : {}),
  });
  const arr = createArr({
    dbs,
    config,
    secretKey,
    now,
    ...(opts.channelSend ? { send: opts.channelSend } : {}),
  });
  const notifications = createNotifications({
    dbs,
    config,
    secretKey,
    tracking,
    channels,
    languages: catalog.languages,
    now,
    ...(opts.pushFetch ? { fetch: opts.pushFetch } : {}),
    ...(opts.log ? { log: opts.log } : {}),
  });
  const accounts = createAccounts({
    config,
    dbs,
    authService,
    now,
    mailer,
    ...(opts.log ? { log: opts.log } : {}),
  });
  const admin = createAdmin({ config, dbs, authService, accounts, now });
  const ratings = createRatings({
    db: dbs.catalogDb,
    apiKey: () => config.MDBLIST_API_KEY,
    now,
    ...(config.MDBLIST_API_BASE ? { baseUrl: config.MDBLIST_API_BASE } : {}),
    ...(opts.log ? { log: opts.log } : {}),
  });
  const browse = createBrowse(tmdb, catalog.languages, now);
  /**
   * Write back of one film or episode, as a keyed job that works from state when it runs (ADR
   * 0007). A mark waits a few seconds, so a quick undo writes nothing; the jobs of an import the
   * person chose to send are spread out, so polls and notifications keep their turn.
   */
  let importSlot = 0;
  const enqueueWriteBack = (
    userId: string,
    titleKey: TitleKey,
    episodeId: number | null,
    o: { all: boolean },
  ) => {
    let runAt = now() + WRITE_BACK_DELAY_MS;
    if (o.all) {
      importSlot = Math.max(importSlot + IMPORT_SPACING_MS, runAt);
      runAt = importSlot;
    }
    queue.enqueue(
      "media.writeback",
      { userId, titleKey, episodeId, all: o.all },
      {
        key: `media.writeback${o.all ? ".all" : ""}:${userId}:${titleKey}:${episodeId ?? "film"}`,
        runAt,
        replaceFailed: true,
      },
    );
  };
  // Media servers are a self-hosted thing: on a public instance there is no such module.
  const media =
    config.MODE === "selfhosted"
      ? createMediaServers({
          dbs,
          config,
          secretKey,
          now,
          tracking,
          catalog,
          browse,
          ...(opts.channelSend ? { send: opts.channelSend } : {}),
          ...(opts.log ? { log: opts.log } : {}),
          queueWriteBack: (userId, titleKey, episodeId, o) =>
            enqueueWriteBack(userId, titleKey, episodeId, o),
          onLinked: (serverId: string, userId: string) =>
            queue.enqueue(
              "media.index",
              { serverId, userId },
              { key: `media.index:${serverId}:${userId}`, replaceFailed: true },
            ),
          // One pending poll per server: a burst of webhook calls polls once (ADR 0007).
          onNudge: (serverId: string) =>
            queue.enqueue(
              "media.hook",
              { serverId },
              {
                key: `media.hook:${serverId}`,
                runAt: now() + (opts.mediaHookDelayMs ?? 10_000),
              },
            ),
        })
      : undefined;
  const jellyfinPlugin = media
    ? createJellyfinPlugin({
        dbs,
        config,
        secretKey,
        now,
        tracking,
        media,
        ...(opts.channelSend ? { send: opts.channelSend } : {}),
        ...(opts.log ? { log: opts.log } : {}),
        onWork: (serverId) =>
          queue.enqueue(
            "media.plugin",
            { serverId },
            { key: `media.plugin:${serverId}`, replaceFailed: true },
          ),
      })
    : undefined;
  // Sign in with Jellyfin asks the same servers.
  authService.bindMedia(media);
  const forYou = createForYou({ dbs, browse, languages: catalog.languages });
  const myServer = createMyServer({ dbs, browse, media, now, languages: catalog.languages });
  const people = createPeople(tmdb, catalog.languages, now);
  const follows = createFollows({
    dbs,
    people,
    now,
    announce: (userId, p) =>
      notifications.announcePerson(userId, {
        personId: p.personId,
        personName: p.personName,
        titleKey: p.credit.key,
        title: p.credit.title,
        soon: p.credit.date === null || p.credit.date > new Date(now()).toISOString().slice(0, 10),
      }),
  });
  const images = createImageCache({
    db: dbs.catalogDb,
    dir: join(config.DATA_DIR, "images"),
    maxBytes: config.IMAGE_CACHE_MAX_MB * 1024 * 1024,
    now,
    ...(config.TMDB_IMAGE_BASE ? { baseUrl: config.TMDB_IMAGE_BASE } : {}),
  });
  // Exact air times from TVmaze; derived tracking rows follow when they change.
  const airtimes = createAirtimes({
    libraryOnly,
    db: dbs.catalogDb,
    tvmaze: createTvmaze({
      now,
      ...(config.TVMAZE_API_BASE ? { baseUrl: config.TVMAZE_API_BASE } : {}),
    }),
    now,
  });
  airtimes.onChanged((key) => {
    try {
      late.tracking?.recomputeForTitle(key);
    } catch (e) {
      console.error(`Recompute after air times of ${key} failed: ${(e as Error).message}`);
    }
  });
  registerCatalogJobs(queue, catalog, tmdb, now);
  registerAirtimeJob(queue, airtimes, now);
  // Date-driven changes (an episode airs, a series goes quiet) happen without any event.
  queue.register(
    "tracking.sweep",
    () => {
      tracking.sweep();
    },
    { next: (t) => Math.floor(t / 3_600_000) * 3_600_000 + 3_600_000 + 2 * 60_000 },
  );
  queue.register("tracking.rebuild", async (job) => {
    const userId = (job.payload as { userId?: string } | null)?.userId;
    if (userId) await tracking.rebuildInBatches(userId);
  });
  queue.enqueue("tracking.sweep", null, { key: "tracking.sweep", runAt: now() + 60_000 });
  // Public instance: unconfirmed accounts are removed after a week.
  queue.register(
    "accounts.purge-unconfirmed",
    () => {
      authService.purgeUnconfirmed();
    },
    { next: (t) => t + 24 * 3_600_000 },
  );
  queue.enqueue("accounts.purge-unconfirmed", null, {
    key: "accounts.purge-unconfirmed",
    runAt: now() + 30 * 60_000,
  });
  // External scores: what pages asked for, and the weekly refresh. Only with a key.
  queue.register(
    "ratings.refresh",
    async () => {
      await ratings.refreshDue(20);
    },
    { next: (t) => t + 10 * 60_000 },
  );
  queue.enqueue("ratings.refresh", null, { key: "ratings.refresh", runAt: now() + 2 * 60_000 });
  // Public instance: accounts whose grace period is over are erased, checked hourly.
  queue.register(
    "accounts.erase-due",
    () => {
      accounts.eraseDue();
    },
    { next: (t) => Math.floor(t / 3_600_000) * 3_600_000 + 3_600_000 + 5 * 60_000 },
  );
  queue.enqueue("accounts.erase-due", null, {
    key: "accounts.erase-due",
    runAt: now() + 10 * 60_000,
  });
  // Public comments: erase what the retention rules say, hourly (ADR 0022).
  queue.register(
    "comments.sweep",
    () => {
      comments.moderation.sweep();
    },
    { next: (t) => Math.floor(t / 3_600_000) * 3_600_000 + 3_600_000 + 10 * 60_000 },
  );
  queue.enqueue("comments.sweep", null, { key: "comments.sweep", runAt: now() + 15 * 60_000 });
  // New episodes into the list, and push when it is due (ADR 0018); every ten minutes.
  queue.register(
    "notifications.run",
    async () => {
      await notifications.run();
    },
    { next: (t) => t + 10 * 60_000 },
  );
  queue.enqueue("notifications.run", null, { key: "notifications.run", runAt: now() + 3 * 60_000 });
  // Seerr requests made here that reached the media server: the people who asked hear it.
  queue.register(
    "arr.available",
    async () => {
      await arr.newlyAvailable(async (r) => {
        await notifications.announceOnServer(r.userId, r.titleKey, r.requestedAt);
      });
    },
    { next: (t) => t + 10 * 60_000 },
  );
  queue.enqueue("arr.available", null, { key: "arr.available", runAt: now() + 4 * 60_000 });
  const serverNews = media
    ? createServerNews({
        dbs,
        now,
        timeZone: (userId) => tracking.prefs(userId).timezone,
        notifications,
      })
    : undefined;
  // Jellyfin and Emby: what linked users played since the last look (ADR 0007).
  if (media) {
    // What arrived on people's servers, after the index and its matching had their turn.
    queue.register("media.news", async () => void (await serverNews?.run()), {
      next: (t) => t + 10 * 60_000,
    });
    queue.enqueue("media.news", null, { key: "media.news", runAt: now() + 8 * 60_000 });
    queue.register(
      "media.poll",
      async () => {
        // Also what the plugin's own job did not get to, or could not do while a server was away.
        await jellyfinPlugin?.handle();
        await media.poll();
        // What is on the servers: each link at most every half hour, all of it once a day.
        await media.look();
      },
      { next: (t) => t + 5 * 60_000 },
    );
    queue.register("media.index", async (job) => {
      const p = (job.payload ?? {}) as { serverId?: string; userId?: string };
      if (p.serverId && p.userId) await media.lookNow(p.serverId, p.userId);
    });
    // Searches and catalog facts for what the index found, a small batch at a time.
    queue.register(
      "media.catalog",
      async () => {
        await media.library.fill();
      },
      { next: (t) => t + 60_000 },
    );
    queue.enqueue("media.catalog", null, { key: "media.catalog", runAt: now() + 6 * 60_000 });
    queue.enqueue("media.poll", null, { key: "media.poll", runAt: now() + 5 * 60_000 });
    // Marks the person made (never imports, never viewings that came from a media server, so
    // nothing echoes and no history is replayed) go to the servers they turned write back on for:
    // one keyed job per film or episode, which works from the state at the time it runs.
    onViewingChange = (userId, changes) => {
      const mine = changes.filter((c) => WRITE_BACK_SOURCES.has(c.source));
      if (!mine.length || !media.wantsWriteBack(userId)) return;
      for (const c of mine) enqueueWriteBack(userId, c.titleKey, c.episodeId, { all: false });
    };
    queue.register("media.writeback", async (job) => {
      const p = (job.payload ?? {}) as {
        userId?: string;
        titleKey?: TitleKey;
        episodeId?: number | null;
        all?: boolean;
      };
      if (p.userId && p.titleKey) {
        await media.writeBack(p.userId, p.titleKey, p.episodeId ?? null, { all: p.all === true });
      }
    });
    queue.register("media.plugin", async (job) => {
      const { serverId } = (job.payload ?? {}) as { serverId?: string };
      const waiting = await jellyfinPlugin?.handle(serverId);
      if (waiting) throw new RescheduleJob(waiting, 30_000);
    });
    // A webhook asked for a server's poll now; first imports stay with the scheduled poll.
    queue.register("media.hook", async (job) => {
      const { serverId } = (job.payload ?? {}) as { serverId?: string };
      if (serverId) await media.poll(serverId, { importsToo: false });
    });
  }
  // New films and series with the people someone follows; once a day.
  queue.register(
    "people.follows",
    async () => {
      await follows.check();
    },
    { next: (t) => t + 24 * 3_600_000 },
  );
  queue.enqueue("people.follows", null, { key: "people.follows", runAt: now() + 20 * 60_000 });
  // December: the year in review is ready, said once to everyone who watched something.
  queue.register(
    "notifications.year-review",
    async () => {
      await notifications.announceYearReviews();
    },
    { next: (t) => t + 24 * 3_600_000 },
  );
  queue.enqueue("notifications.year-review", null, {
    key: "notifications.year-review",
    runAt: now() + 30 * 60_000,
  });

  // The opt-in update check (ADR 0011): self-hosted only, since the operator deploys a
  // public instance. The job runs hourly and asks GitHub only when on and the last answer is a day old.
  const updates =
    config.MODE === "selfhosted"
      ? createUpdateCheck({
          db: dbs.appDb,
          version: opts.updates?.version ?? SERVER_VERSION,
          now,
          // Admins hear once per version in their notifications (engineering §9).
          onAvailable: (r) => notifications.announceUpdate(r.version).then(() => {}),
          ...(opts.updates?.repository ? { repository: opts.updates.repository } : {}),
          ...(opts.updates?.send ? { send: opts.updates.send } : {}),
          ...(opts.log ? { log: opts.log } : {}),
        })
      : undefined;
  if (updates) {
    queue.register(
      "updates.check",
      async () => {
        await updates.check();
      },
      { next: (t) => t + 3_600_000 },
    );
    queue.enqueue("updates.check", null, { key: "updates.check", runAt: now() + 10 * 60_000 });
  }

  const jobLoop = config.WORKER !== "off";
  const stopLoop = jobLoop ? queue.start() : async () => {};
  const system = createSystem({
    dbs,
    dataDir: config.DATA_DIR,
    version: opts.updates?.version ?? SERVER_VERSION,
    startedAt,
    jobLoop,
    periodic: queue.isPeriodic,
    now,
  });

  return {
    dbs,
    queue,
    authService,
    tmdb,
    catalog,
    airtimes,
    browse,
    images,
    tracking,
    calendar,
    diary,
    notifications,
    serverNews,
    accounts,
    admin,
    ratings,
    people,
    follows,
    media,
    jellyfinPlugin,
    stats,
    lists,
    social,
    comments,
    links,
    avatars,
    channels,
    arr,
    switching,
    forYou,
    myServer,
    updates,
    system,
    // Backups on the System page: self-hosted only; on a public instance the operator runs them.
    backupAdmin: config.MODE === "selfhosted" ? backups : undefined,
    backups,
    metadataKey,
    secretKey,
    applied,
    async stop() {
      await stopLoop();
      await backups.idle();
      dbs.close();
      lock.release();
    },
  };
}
