// Works out which TMDB key the server uses and where it came from.

import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import type { Config } from "../config.ts";
import { decrypt, encrypt } from "../secret-key.ts";
import { deleteSetting, getSetting, setSetting } from "../settings.ts";

const SETTING = "tmdbCredential";

/**
 * The project key built into a release (ADR 0005). Empty until the project registers one;
 * set at build time, never committed.
 */
export const PROJECT_TMDB_KEY: string = "";

/** `admin-unreadable`: a key was stored but secret.key cannot decrypt it; the admin UI asks again. */
export type CredentialSource = "admin" | "admin-unreadable" | "environment" | "project" | "none";

/** ADR 0005 order: a key set in the admin UI wins, then TMDB_API_KEY, then the project key. */
export function tmdbCredential(
  db: NodeSQLiteDatabase,
  config: Config,
  secretKey: Buffer,
): { value: string | undefined; source: CredentialSource } {
  const sealed = getSetting<string>(db, SETTING);
  let unreadable = false;
  if (sealed) {
    try {
      return { value: decrypt(secretKey, sealed), source: "admin" };
    } catch {
      // Sealed with a key we no longer have. Keep working on the other keys, but say so.
      unreadable = true;
    }
  }
  const fallback = (value: string | undefined, source: CredentialSource) => ({
    value,
    source: unreadable ? ("admin-unreadable" as const) : source,
  });
  if (config.TMDB_API_KEY) return fallback(config.TMDB_API_KEY, "environment");
  if (PROJECT_TMDB_KEY) return fallback(PROJECT_TMDB_KEY, "project");
  return fallback(undefined, "none");
}

/** Stored encrypted, like every integration credential (engineering §1.1). */
export function setTmdbCredential(db: NodeSQLiteDatabase, secretKey: Buffer, value: string | null) {
  if (value === null) deleteSetting(db, SETTING);
  else setSetting(db, SETTING, encrypt(secretKey, value));
}
