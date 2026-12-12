import { eq } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import type { Config } from "./config.ts";
import { instanceSettings } from "./db/schema/app.ts";

/** Runtime instance settings (engineering §1), stored in app.db. */
export function getSetting<T>(db: NodeSQLiteDatabase, key: string): T | undefined {
  const row = db.select().from(instanceSettings).where(eq(instanceSettings.key, key)).get();
  return row?.value as T | undefined;
}

/** Stores a setting as JSON. */
export function setSetting(db: NodeSQLiteDatabase, key: string, value: unknown, now = Date.now()) {
  db.insert(instanceSettings)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: instanceSettings.key, set: { value, updatedAt: now } })
    .run();
}

/** A setting's value and whether it comes from the database or the environment. */
export interface Effective<T> {
  value: T | undefined;
  /** True when an environment variable overrides the stored value; the admin UI shows it locked. */
  fromEnv: boolean;
}

/** PUBLIC_URL and TRUSTED_PROXIES: the environment wins over the stored value when set. */
export function publicUrl(db: NodeSQLiteDatabase, config: Config): Effective<string> {
  // No trailing slash, so addresses built from it never hold a `//`.
  const trim = (v: string | undefined) => v?.replace(/\/+$/, "");
  if (config.PUBLIC_URL) return { value: trim(config.PUBLIC_URL), fromEnv: true };
  return { value: trim(getSetting<string>(db, "publicUrl")), fromEnv: false };
}

/** The proxies whose forwarded headers are believed (ADR 0012). */
export function trustedProxies(db: NodeSQLiteDatabase, config: Config): Effective<string[]> {
  if (config.TRUSTED_PROXIES) return { value: config.TRUSTED_PROXIES, fromEnv: true };
  return { value: getSetting<string[]>(db, "trustedProxies") ?? [], fromEnv: false };
}

/** Self-hosted: whether members may point their notification channels at local addresses. */
export function memberLocalAddresses(db: NodeSQLiteDatabase): boolean {
  return getSetting<boolean>(db, "memberLocalAddresses") ?? false;
}

const LEGAL_EMPTY = {
  operatorName: "",
  contactEmail: "",
  hostingProvider: "",
  backupRetention: "",
};

/** The operator's legal details (public instance), and whether every one of them is filled in. */
export function legalDetails(db: NodeSQLiteDatabase) {
  const stored = {
    ...LEGAL_EMPTY,
    ...(getSetting<Partial<typeof LEGAL_EMPTY>>(db, "legal") ?? {}),
  };
  return { ...stored, complete: Object.values(stored).every((v) => v.trim() !== "") };
}

/** Removes a setting, so its default applies again. */
export function deleteSetting(db: NodeSQLiteDatabase, key: string) {
  db.delete(instanceSettings).where(eq(instanceSettings.key, key)).run();
}
