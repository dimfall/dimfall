import {
  compareVersions,
  DEV_VERSION,
  isUpdate,
  notesSayMigrations,
  plainNotes,
  REPOSITORY,
  repositoryKnown,
  type Version,
  versionOfTag,
} from "@dimfall/core";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { z } from "zod";
import { outgoing } from "../http/outgoing.ts";
import { getSetting, setSetting } from "../settings.ts";

/**
 * The update check (ADR 0011, engineering §9): an opt-in service for self-hosted admins.
 * When the admin switches it on, the server asks GitHub's API for the latest release of the
 * project, at most about once a day and when the admin asks, and keeps the answer. The request
 * carries nothing about the instance or its people: no version, no ID, a generic User-Agent,
 * and the ETag of the previous answer so an unchanged one costs nothing against the rate limit.
 * Nothing waits on it: it runs as a job, or when the admin presses "Check now".
 */

/** The release channels an admin can follow. */
export const UPDATE_CHANNELS = ["stable", "beta"] as const;
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];

/** What the admin chose for the update check. */
export interface UpdateSettings {
  enabled: boolean;
  channel: UpdateChannel;
}

/** A newer release found on GitHub. */
export interface AvailableRelease {
  version: string;
  /** The release page on GitHub. */
  url: string;
  /** The notes as plain text (never HTML). */
  notes: string;
  /** The notes carry the warning that this release migrates the database. */
  migrations: boolean;
  publishedAt: string | null;
  prerelease: boolean;
}

interface Stored {
  channel: UpdateChannel;
  /** When GitHub last answered (200, 304 or 404). */
  checkedAt: number | null;
  /** When a request was last made, answered or not. */
  attemptedAt: number;
  etag: string | null;
  release: AvailableRelease | null;
  error: "failed" | "rate_limited" | null;
  /** Rate limited: no request before this time. */
  retryAt: number | null;
}

/** Where the update check stands. */
export type UpdateState =
  | "off"
  /** A development build (0.0.0): there is nothing to compare with. */
  | "dev"
  /** The build does not know its repository (the placeholder is still in `REPOSITORY`). */
  | "unconfigured"
  /** Switched on, not asked yet. */
  | "pending"
  | "current"
  | "available"
  | "failed";

/** The settings together with the last result, for the System page. */
export interface UpdateStatus extends UpdateSettings {
  current: string;
  state: UpdateState;
  checkedAt: number | null;
  /** The newest release on the chosen channel, when one is known. */
  latest: AvailableRelease | null;
  /** Why the last attempt did not get an answer, when it did not. */
  error: "failed" | "rate_limited" | null;
  retryAt: number | null;
}

const SETTINGS_KEY = "updateCheck";
const STATE_KEY = "updateCheckState";
/** Rate limited: no request to GitHub before this time, on any channel. */
const RETRY_KEY = "updateCheckRetryAt";
const API = "https://api.github.com";
/** The job runs hourly; a request goes out only when the last one is this old. */
export const CHECK_EVERY_MS = 23 * 3_600_000;
/** "Check now" answers from the cache when it was pressed this recently. */
const MANUAL_GAP_MS = 60_000;
/** GitHub's answers for one release, or the first page of the list (beta channel). */
const MAX_BYTES = 1024 * 1024;

const releaseSchema = z.object({
  tag_name: z.string(),
  html_url: z.url({ protocol: /^https$/, hostname: /^github\.com$/ }),
  body: z.string().nullish(),
  published_at: z.string().nullish(),
  prerelease: z.boolean().default(false),
  draft: z.boolean().default(false),
});
type GithubRelease = z.infer<typeof releaseSchema>;

/** The services and test hooks the update check is built from. */
export interface UpdateCheckOptions {
  db: NodeSQLiteDatabase;
  /** The running version, stamped in by the release build. */
  version: string;
  /** `owner/name` on GitHub. */
  repository?: string;
  now?: () => number;
  send?: typeof outgoing;
  log?: (line: string) => void;
  /**
   * Called after every check that leaves a newer release on the chosen channel (also when the
   * answer came from the cache), so a failed call is tried again with the next hourly run. The
   * callee keeps what it announced; it is never called for an off, dev or unconfigured check.
   */
  onAvailable?: (release: AvailableRelease) => void | Promise<void>;
}

/** Creates the update check: the settings, the daily job and a check on demand. */
export function createUpdateCheck(o: UpdateCheckOptions) {
  const now = o.now ?? Date.now;
  const send = o.send ?? outgoing;
  const log = o.log ?? console.log;
  const repo = o.repository ?? REPOSITORY;
  let inFlight: Promise<void> | null = null;

  function settings(): UpdateSettings {
    const s = getSetting<Partial<UpdateSettings>>(o.db, SETTINGS_KEY) ?? {};
    return { enabled: s.enabled === true, channel: s.channel === "beta" ? "beta" : "stable" };
  }

  function stored(channel: UpdateChannel): Stored | null {
    const s = getSetting<Stored>(o.db, STATE_KEY);
    // A different channel's answer says nothing about this one.
    return s && s.channel === channel ? s : null;
  }

  function save(s: Stored) {
    setSetting(o.db, STATE_KEY, s, now());
  }

  /** Why no request can be made at all, or null. */
  function blocked(s: UpdateSettings): UpdateState | null {
    if (!s.enabled) return "off";
    if (o.version === DEV_VERSION) return "dev";
    if (!repositoryKnown(repo)) return "unconfigured";
    return null;
  }

  function status(): UpdateStatus {
    const s = settings();
    const base = {
      ...s,
      current: o.version,
      checkedAt: null,
      latest: null,
      error: null,
      retryAt: null,
    };
    const stop = blocked(s);
    if (stop) return { ...base, state: stop };
    const c = stored(s.channel);
    if (!c) return { ...base, state: "pending" };
    const newer = c.release && isUpdate(o.version, c.release.version) ? c.release : null;
    const state: UpdateState = newer
      ? "available"
      : c.error
        ? "failed"
        : c.checkedAt === null
          ? "pending"
          : "current";
    return {
      ...s,
      current: o.version,
      state,
      checkedAt: c.checkedAt,
      latest: c.release,
      error: c.error,
      retryAt: c.retryAt,
    };
  }

  function toAvailable(r: GithubRelease, v: Version): AvailableRelease {
    const body = r.body ?? "";
    return {
      version: v.text,
      url: r.html_url,
      notes: plainNotes(body),
      migrations: notesSayMigrations(body),
      publishedAt: r.published_at ?? null,
      prerelease: r.prerelease,
    };
  }

  /** The release to offer from GitHub's answer: the newest one with a release tag. */
  function pick(text: string, channel: UpdateChannel): AvailableRelease | null {
    const json: unknown = JSON.parse(text);
    const list =
      channel === "stable" ? [releaseSchema.parse(json)] : z.array(releaseSchema).parse(json);
    let best: { r: GithubRelease; v: Version } | null = null;
    for (const r of list) {
      const v = versionOfTag(r.tag_name);
      if (!v || r.draft || (channel === "stable" && (r.prerelease || v.beta !== null))) continue;
      if (!best || compareVersions(v, best.v) > 0) best = { r, v };
    }
    return best ? toAvailable(best.r, best.v) : null;
  }

  async function ask(s: UpdateSettings, before: Stored | null) {
    const t = now();
    const next: Stored = {
      channel: s.channel,
      checkedAt: before?.checkedAt ?? null,
      attemptedAt: t,
      etag: before?.etag ?? null,
      release: before?.release ?? null,
      error: null,
      retryAt: null,
    };
    const path =
      s.channel === "stable"
        ? `/repos/${repo}/releases/latest`
        : `/repos/${repo}/releases?per_page=10`;
    try {
      const res = await send(
        `${API}${path}`,
        {
          method: "GET",
          headers: {
            accept: "application/vnd.github+json",
            "x-github-api-version": "2022-11-28",
            ...(next.etag ? { "if-none-match": next.etag } : {}),
          },
          timeoutMs: 10_000,
          maxBytes: MAX_BYTES,
          responseHeaders: ["etag", "x-ratelimit-remaining", "x-ratelimit-reset", "retry-after"],
        },
        // Only self-hosted servers check; api.github.com is a public address either way.
        { publicInstance: false },
      );
      const h = res.headers ?? {};
      if (res.status === 304) {
        next.checkedAt = t;
      } else if (res.status === 404) {
        // No release yet (stable has none until the first one is published).
        Object.assign(next, { checkedAt: t, etag: null, release: null });
      } else if (res.status === 200 && !res.truncated) {
        Object.assign(next, {
          checkedAt: t,
          etag: h.etag ?? null,
          release: pick(res.text, s.channel),
        });
      } else if (
        (res.status === 403 || res.status === 429) &&
        (h["x-ratelimit-remaining"] === "0" || h["retry-after"] !== undefined)
      ) {
        const retryAfter = Number(h["retry-after"]);
        const reset = Number(h["x-ratelimit-reset"]) * 1000;
        const until = Number.isFinite(retryAfter) && retryAfter > 0 ? t + retryAfter * 1000 : reset;
        next.error = "rate_limited";
        // At least a minute, at most a day.
        next.retryAt = Math.min(
          t + 24 * 3_600_000,
          Math.max(t + 60_000, Number.isFinite(until) ? until : 0),
        );
        setSetting(o.db, RETRY_KEY, next.retryAt, t);
        log(`Update check: GitHub's rate limit is reached; next try after ${next.retryAt}.`);
      } else if (res.truncated) {
        next.error = "failed";
        log("Update check: GitHub's answer was larger than expected and was not read.");
      } else {
        next.error = "failed";
        log(`Update check: GitHub answered ${res.status}.`);
      }
    } catch (e) {
      next.error = "failed";
      log(`Update check failed: ${(e as Error).message}`);
    }
    save(next);
  }

  /**
   * Asks GitHub when the check is on and due. `manual` (the admin's "Check now") skips the daily
   * wait, but not a rate limit, and answers from the cache when pressed again within a minute.
   */
  async function check(opts: { manual?: boolean } = {}): Promise<UpdateStatus> {
    const result = await runCheck(opts);
    if (result.state === "available" && result.latest && o.onAvailable) {
      try {
        await o.onAvailable(result.latest);
      } catch (e) {
        log(`Update announcement failed: ${(e as Error).message}`);
      }
    }
    return result;
  }

  async function runCheck(opts: { manual?: boolean }): Promise<UpdateStatus> {
    const s = settings();
    if (blocked(s)) return status();
    if (inFlight) {
      await inFlight;
      // The channel may have changed meanwhile: go through the gate again for the current one.
      return runCheck(opts);
    }
    const before = stored(s.channel);
    const t = now();
    // GitHub's rate limit is per address, whatever the channel.
    const retryAt = getSetting<number>(o.db, RETRY_KEY) ?? 0;
    if (retryAt > t) return status();
    const gap = opts.manual ? MANUAL_GAP_MS : CHECK_EVERY_MS;
    if (before && t - before.attemptedAt < gap) return status();
    inFlight = ask(s, before).finally(() => {
      inFlight = null;
    });
    await inFlight;
    return status();
  }

  function configure(change: Partial<UpdateSettings>): UpdateStatus {
    const next = { ...settings(), ...change };
    setSetting(o.db, SETTINGS_KEY, next, now());
    return status();
  }

  return { status, check, configure, settings };
}

export type UpdateCheck = ReturnType<typeof createUpdateCheck>;
