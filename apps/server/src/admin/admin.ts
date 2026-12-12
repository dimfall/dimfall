import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { Accounts } from "../account/account.ts";
import { isAdminRole, NO_EMAIL_DOMAIN } from "../auth/auth.ts";
import type { AuthService } from "../auth/service.ts";
import type { Config } from "../config.ts";
import { APP_DB, CATALOG_DB, type Databases } from "../db/open.ts";
import { user } from "../db/schema/app.ts";
import { publicUrl } from "../settings.ts";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** How long a reset link made by a self-hosted admin works (engineering §3). */
const RESET_LINK_MS = 24 * 3_600_000;
/** Users per page in the admin list. */
export const PAGE = 50;

/** The services the admin service is built from. */
export interface AdminOptions {
  config: Config;
  dbs: Databases;
  authService: AuthService;
  accounts: Accounts;
  now: () => number;
}

/** A user as the admin list shows them. */
export interface ManagedUser {
  id: string;
  username: string | null;
  name: string;
  email: string | null;
  role: "admin" | "member";
  createdAt: number;
  lastActiveAt: number | null;
  emailVerified: boolean;
  blocked: boolean;
  deletionPending: boolean;
}

const escapeLike = (s: string) => s.replace(/[!%_]/g, (c) => `!${c}`);

/**
 * What the operator (public instance) or admin (self-hosted) may see and do with accounts: counts, a user
 * list and account actions. Never anyone's history, reviews or sessions (ADR 0009).
 */
export function createAdmin({ config, dbs, authService, accounts, now }: AdminOptions) {
  const db = dbs.app;

  function stats() {
    const t = now();
    const count = (sql: string, ...args: number[]) =>
      (db.prepare(sql).get(...args) as { n: number }).n;
    const since = (ms: number) =>
      count("SELECT count(DISTINCT user_id) AS n FROM session WHERE updated_at >= ?", t - ms);
    const weeks = 8;
    const first = t - weeks * WEEK;
    const rows = db
      .prepare("SELECT created_at AS at FROM user WHERE created_at >= ?")
      .all(first) as {
      at: number;
    }[];
    const perWeek = Array.from({ length: weeks }, (_, i) => ({
      weekStart: new Date(first + i * WEEK).toISOString().slice(0, 10),
      signups: 0,
    }));
    for (const { at } of rows) {
      const i = Math.min(weeks - 1, Math.floor((at - first) / WEEK));
      (perWeek[i] as { signups: number }).signups += 1;
    }
    const size = (file: string) => {
      try {
        return statSync(join(config.DATA_DIR, file)).size;
      } catch {
        return 0;
      }
    };
    return {
      accounts: count("SELECT count(*) AS n FROM user"),
      unconfirmed: count(
        "SELECT count(*) AS n FROM user WHERE email_verified = 0 AND coalesce(role, '') NOT LIKE '%admin%'",
      ),
      active7: since(7 * DAY),
      active30: since(30 * DAY),
      signupsPerWeek: perWeek,
      storageBytes: size(APP_DB) + size(CATALOG_DB),
    };
  }

  function listUsers(q: string, offset: number) {
    const like = `%${escapeLike(q.trim().toLowerCase())}%`;
    const rows = db
      .prepare(
        `SELECT u.id, u.username, u.display_username AS displayUsername, u.name, u.email, u.role,
                u.created_at AS createdAt, u.email_verified AS emailVerified, u.banned,
                (SELECT max(s.updated_at) FROM session s WHERE s.user_id = u.id) AS lastActiveAt,
                EXISTS (SELECT 1 FROM account_deletions d WHERE d.user_id = u.id) AS pending
         FROM user u
         WHERE ? = '%%' OR lower(u.username) LIKE ? ESCAPE '!' OR lower(u.email) LIKE ? ESCAPE '!'
         ORDER BY u.created_at DESC, u.id LIMIT ? OFFSET ?`,
      )
      .all(like, like, like, PAGE + 1, offset) as Record<string, unknown>[];
    const users: ManagedUser[] = rows.slice(0, PAGE).map((r) => ({
      id: r.id as string,
      username: (r.displayUsername ?? r.username) as string | null,
      name: r.name as string,
      email: String(r.email).endsWith(`@${NO_EMAIL_DOMAIN}`) ? null : (r.email as string),
      role: isAdminRole(r.role as string) ? "admin" : "member",
      createdAt: r.createdAt as number,
      lastActiveAt: (r.lastActiveAt as number | null) ?? null,
      emailVerified: Boolean(r.emailVerified),
      blocked: Boolean(r.banned),
      deletionPending: Boolean(r.pending),
    }));
    return { users, nextOffset: rows.length > PAGE ? offset + PAGE : null };
  }

  const find = (id: string) => dbs.appDb.select().from(user).where(eq(user.id, id)).get();

  /** A one-time link for a person who cannot sign in; the admin passes it on (engineering §3). */
  async function resetLink(id: string) {
    const target = find(id);
    if (!target) return null;
    const ctx = await authService.auth.$context;
    const token = randomBytes(24).toString("base64url");
    const expiresAt = new Date(now() + RESET_LINK_MS);
    await ctx.internalAdapter.createVerificationValue({
      identifier: `reset-password:${token}`,
      value: id,
      expiresAt,
    });
    return { token, expiresAt: expiresAt.getTime() };
  }

  /** Never leaves the instance without an admin that is staying (ADR 0009). */
  const wouldLoseLastAdmin = (id: string) => {
    const target = find(id);
    return Boolean(
      target &&
        isAdminRole(target.role) &&
        authService.activeAdminIds().filter((a) => a !== id).length === 0,
    );
  };

  /**
   * Make someone admin or a member again. The check and the write run in one synchronous step, so
   * two admins demoting each other at once cannot leave the server without one (ADR 0009).
   */
  function setRole(id: string, role: "admin" | "member"): "ok" | "last_admin" {
    if (role === "member" && wouldLoseLastAdmin(id)) return "last_admin";
    db.prepare("UPDATE user SET role = ?, updated_at = ? WHERE id = ?").run(role, now(), id);
    return "ok";
  }

  /**
   * `reset-admin` on the server (engineering §3): a one-time reset link for an admin, the same as
   * "Make reset link". With one admin no name is needed; with several, the username says which.
   */
  async function resetAdmin(
    username?: string,
  ): Promise<
    { ok: true; username: string; url: string; expiresAt: number } | { ok: false; message: string }
  > {
    const admins = (
      db.prepare("SELECT id, username, role FROM user ORDER BY created_at, id").all() as {
        id: string;
        username: string | null;
        role: string | null;
      }[]
    ).filter((u) => isAdminRole(u.role));
    const names = admins.map((a) => a.username ?? a.id).join(", ");
    let target: (typeof admins)[number] | undefined;
    if (username) {
      const wanted = username.trim().toLowerCase();
      target = admins.find((a) => a.username?.toLowerCase() === wanted || a.id === username.trim());
      if (!target) {
        return {
          ok: false,
          message: `"${username}" is not an admin here. Admins: ${names || "none"}.`,
        };
      }
    } else if (admins.length === 1) {
      target = admins[0];
    } else if (admins.length === 0) {
      return { ok: false, message: "No account here is an admin." };
    } else {
      return {
        ok: false,
        message: `There are several admins: ${names}. Add the username: reset-admin <username>.`,
      };
    }
    const chosen = target as (typeof admins)[number];
    const link = await resetLink(chosen.id);
    if (!link) return { ok: false, message: "That account no longer exists." };
    const base = publicUrl(dbs.appDb, config).value?.replace(/\/+$/, "") ?? "";
    return {
      ok: true,
      username: chosen.username ?? chosen.id,
      url: `${base}/reset-password?token=${link.token}`,
      expiresAt: link.expiresAt,
    };
  }

  return {
    stats,
    listUsers,
    find,
    resetLink,
    resetAdmin,
    setRole,
    wouldLoseLastAdmin,
    erase: accounts.eraseNow,
  };
}

export type Admin = ReturnType<typeof createAdmin>;
