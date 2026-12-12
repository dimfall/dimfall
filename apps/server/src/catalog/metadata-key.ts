// The admin's own TMDB key: check it against TMDB, store it encrypted, report where the key in use comes from.

import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { z } from "zod";
import type { Config } from "../config.ts";
import { type CredentialSource, setTmdbCredential, tmdbCredential } from "./credential.ts";
import { createTmdb, TmdbAuthError } from "./tmdb.ts";

/** TMDB refused the key an admin tried to save. */
export class MetadataKeyRejected extends Error {}

/**
 * The TMDB key an admin sets in the app (ADR 0005, engineering §1): it wins over TMDB_API_KEY and
 * the project key, is stored encrypted, and is tried against TMDB before it is kept, so a typo
 * never replaces a key that works. The key itself is never handed back, only where it comes from.
 */
export function createMetadataKey(o: {
  db: NodeSQLiteDatabase;
  config: Config;
  secretKey: Buffer;
  fetch?: typeof fetch;
}) {
  const status = (): CredentialSource => tmdbCredential(o.db, o.config, o.secretKey).source;

  async function set(value: string | null) {
    if (value !== null) {
      const tmdb = createTmdb({
        credential: () => value,
        ...(o.config.TMDB_API_BASE ? { baseUrl: o.config.TMDB_API_BASE } : {}),
        ...(o.fetch ? { fetch: o.fetch } : {}),
      });
      try {
        await tmdb.get("/configuration", {}, z.object({}).passthrough());
      } catch (e) {
        if (e instanceof TmdbAuthError) throw new MetadataKeyRejected("TMDB refused the key");
        throw e;
      }
    }
    setTmdbCredential(o.db, o.secretKey, value);
    return status();
  }

  return { status, set };
}

export type MetadataKey = ReturnType<typeof createMetadataKey>;
