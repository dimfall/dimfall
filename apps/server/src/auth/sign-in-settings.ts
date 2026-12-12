import { createHash } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { invites, mediaServers } from "../db/schema/app.ts";
import { user } from "../db/schema/auth.ts";
import { getSetting } from "../settings.ts";

/** Sign in with Jellyfin and OIDC: what the admin switched on (brief sso-server). */
export const JELLYFIN_ID = "jellyfin";
/** The shape of an OIDC provider's ID. */
export const PROVIDER_ID = /^[a-z0-9-]{2,32}$/;

/** Whether OIDC and Jellyfin sign-in may create accounts freely or only with an invite. */
export type NewAccounts = "open" | "invite";

export interface JellyfinSetting {
  enabled: boolean;
  serverId: string | null;
  newAccounts: NewAccounts;
}

export interface OidcSetting {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  /** The client secret, sealed with secret.key; never sent anywhere. */
  secretSealed: string;
  newAccounts: NewAccounts;
  enabled: boolean;
}

export const SETTING_JELLYFIN = "signInJellyfin";
export const SETTING_OIDC = "signInOidc";

/** The admin's Jellyfin sign-in setting. */
export function jellyfinSetting(db: NodeSQLiteDatabase): JellyfinSetting {
  const stored = getSetting<Partial<JellyfinSetting>>(db, SETTING_JELLYFIN) ?? {};
  return {
    enabled: stored.enabled === true,
    serverId: stored.serverId ?? null,
    newAccounts: stored.newAccounts === "open" ? "open" : "invite",
  };
}

/** The admin's OIDC providers. */
export function oidcSettings(db: NodeSQLiteDatabase): OidcSetting[] {
  return getSetting<OidcSetting[]>(db, SETTING_OIDC) ?? [];
}

/** The Jellyfin server sign-in goes through, when it is on and the server is still there. */
export function activeJellyfinServer(db: NodeSQLiteDatabase): string | null {
  const s = jellyfinSetting(db);
  if (!s.enabled || !s.serverId) return null;
  const row = db.select().from(mediaServers).where(eq(mediaServers.id, s.serverId)).get();
  return row?.kind === "jellyfin" ? row.id : null;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** An invite that is still open, by the token in its link. */
export function openInvite(db: NodeSQLiteDatabase, token: string, now: number) {
  if (!token) return undefined;
  return db
    .select()
    .from(invites)
    .where(
      and(
        eq(invites.tokenHash, hashToken(token)),
        isNull(invites.usedAt),
        gt(invites.expiresAt, now),
      ),
    )
    .get();
}

/** Takes the invite so it cannot be used twice; false when someone else was first. */
export function claimInvite(db: NodeSQLiteDatabase, id: string, now: number): boolean {
  return Boolean(
    db
      .update(invites)
      .set({ usedAt: now })
      .where(and(eq(invites.id, id), isNull(invites.usedAt)))
      .returning()
      .get(),
  );
}

export function releaseInvite(db: NodeSQLiteDatabase, id: string) {
  db.update(invites).set({ usedAt: null, usedBy: null }).where(eq(invites.id, id)).run();
}

export function inviteUsedBy(db: NodeSQLiteDatabase, id: string, userId: string) {
  db.update(invites).set({ usedBy: userId }).where(eq(invites.id, id)).run();
}

/** One at a time per key, in this process (the server is one process): a queue of promises. */
export function createKeyedLock() {
  const tails = new Map<string, Promise<unknown>>();
  return async function exclusive<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = tails.get(key) ?? Promise.resolve();
    const run = before.then(work, work);
    const tail = run.catch(() => {});
    tails.set(key, tail);
    try {
      return await run;
    } finally {
      if (tails.get(key) === tail) tails.delete(key);
    }
  };
}

/** A name reduced to what a username may hold: lower case letters, digits, dot and underscore. */
export function cleanUsername(raw: string): string {
  let s = raw.toLowerCase().replace(/[^a-z0-9_.]/g, "");
  if (s.length < 3) s = `${s}user`;
  return s.slice(0, 32);
}

/** A username nobody has yet: the cleaned name, with a number after it when it is taken. */
export function uniqueUsername(db: NodeSQLiteDatabase, raw: string): string {
  const base = cleanUsername(raw);
  const taken = (name: string) =>
    Boolean(
      db.select({ id: user.id }).from(user).where(sql`lower(${user.username}) = ${name}`).get(),
    );
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = String(n);
    const name = `${base.slice(0, 32 - suffix.length)}${suffix}`;
    if (!taken(name)) return name;
  }
}
