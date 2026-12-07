import { randomBytes, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import { mediaLinks, mediaServers } from "../db/schema/app.ts";
import { account } from "../db/schema/auth.ts";
import { allowedAddress, checkUrl, type OutgoingPolicy, outgoing } from "../http/outgoing.ts";
import type { MediaServers } from "../integrations/mediaservers.ts";
import { decrypt, encrypt } from "../secret-key.ts";
import { publicUrl, setSetting } from "../settings.ts";
import { type AuthSignIn, NO_EMAIL_DOMAIN } from "./auth.ts";
import {
  activeJellyfinServer,
  createKeyedLock,
  JELLYFIN_ID,
  type JellyfinSetting,
  jellyfinSetting,
  type NewAccounts,
  type OidcSetting,
  oidcSettings,
  SETTING_JELLYFIN,
  SETTING_OIDC,
} from "./sign-in-settings.ts";

/** A refusal with a stable code; the routes turn it into a problem answer. */
export class SignInError extends Error {
  readonly status: 401 | 404 | 409 | 422 | 429 | 502;
  readonly code: string;
  constructor(status: SignInError["status"], code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface SignInServiceOptions {
  config: Config;
  dbs: Databases;
  secretKey: Buffer;
  now: () => number;
  send?: typeof outgoing | undefined;
  log?: ((line: string) => void) | undefined;
  /** Builds Better Auth again so a change applies without a restart. */
  rebuild: () => void;
  /** The media servers, which exist only once the rest is built (self-hosted only). */
  media: () => MediaServers | undefined;
}

export interface Provider {
  id: string;
  name: string;
  kind: "jellyfin" | "oidc";
}

export interface OidcInput {
  id?: string;
  name?: string;
  issuer?: string;
  clientId?: string;
  clientSecret?: string;
  newAccounts?: NewAccounts;
  enabled?: boolean;
}

const discoveryDocument = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string().optional(),
  token_endpoint: z.string().optional(),
  userinfo_endpoint: z.string().optional(),
  jwks_uri: z.string().optional(),
});
const trimSlash = (s: string) => s.replace(/\/+$/, "");

/**
 * Sign in with Jellyfin and OIDC (brief sso-server): what the admin set, what Better Auth gets from
 * it, and each person's own list of ways in. Self-hosted only; on a public instance nothing is ever built.
 */
export function createSignIn(o: SignInServiceOptions) {
  const { config, dbs } = o;
  const db = dbs.appDb;
  const send = o.send ?? outgoing;
  const log = o.log ?? (() => {});
  const selfHosted = config.MODE === "selfhosted";
  const policy: OutgoingPolicy = {
    publicInstance: !selfHosted,
    allowLoopback: config.ALLOW_LOOPBACK_URLS,
  };
  const pub = () => publicUrl(db, config).value;
  const count = (sql: string, ...args: string[]) =>
    ((dbs.app.prepare(sql).get(...args) as { n: number } | undefined)?.n ?? 0) as number;

  const exclusive = createKeyedLock();

  /**
   * How many ways in this person has without `except`: a password, a passkey, and other linked
   * providers that are switched on now (a switched-off one is no way in).
   */
  function otherWaysIn(userId: string, except: string): number {
    const on = new Set(providers().map((p) => p.id));
    const others = (
      dbs.app
        .prepare(
          "SELECT provider_id AS id FROM account WHERE user_id = ? AND provider_id != 'credential'",
        )
        .all(userId) as { id: string }[]
    ).filter((r) => r.id !== except && on.has(r.id)).length;
    return (
      count(
        "SELECT count(*) AS n FROM account WHERE user_id = ? AND provider_id = 'credential' AND password IS NOT NULL",
        userId,
      ) +
      count("SELECT count(*) AS n FROM passkey WHERE user_id = ?", userId) +
      others
    );
  }

  async function linkForTracking(serverId: string, userId: string, remoteId: string) {
    const media = o.media();
    if (!media) return;
    const has = db
      .select({ s: mediaLinks.serverId })
      .from(mediaLinks)
      .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
      .get();
    if (has) return;
    try {
      await media.link(serverId, userId, remoteId);
    } catch (e) {
      log(`Linking a new sign-in to the Jellyfin server failed: ${(e as Error).message}`);
    }
  }

  /** What Better Auth is built from; nothing on a public instance. */
  function forAuth(): AuthSignIn | undefined {
    if (!selfHosted) return undefined;
    const oidc = oidcSettings(db)
      .filter((p) => p.enabled)
      .flatMap((p) => {
        try {
          return [
            {
              id: p.id,
              name: p.name,
              issuer: p.issuer,
              clientId: p.clientId,
              clientSecret: decrypt(o.secretKey, p.secretSealed),
              newAccounts: p.newAccounts,
            },
          ];
        } catch {
          log(`The sign-in provider "${p.id}" is left out: its secret cannot be read any more`);
          return [];
        }
      });
    return {
      oidc,
      now: o.now,
      jellyfin: {
        db,
        now: o.now,
        active: () => {
          const serverId = activeJellyfinServer(db);
          return serverId ? { serverId, newAccounts: jellyfinSetting(db).newAccounts } : null;
        },
        authenticate: async (username, password) => {
          const serverId = activeJellyfinServer(db);
          const media = o.media();
          if (!serverId || !media) {
            throw { code: "unreachable", message: "Jellyfin is not available" };
          }
          // Wrong passwords count per username on the server; the person is the name they typed.
          const r = await media.authenticateByName(
            serverId,
            `in:${username.toLowerCase()}`,
            username,
            password,
          );
          return { serverId, remoteId: r.remote.id, name: r.remote.name };
        },
        linkForTracking,
        exclusive,
        placeholderEmail: (name) => `${name}.${randomBytes(4).toString("hex")}@${NO_EMAIL_DOMAIN}`,
      },
    };
  }

  /** The providers people can sign in with now (enabled ones; OIDC only with a public address). */
  function providers(): Provider[] {
    if (!selfHosted) return [];
    const list: Provider[] = [];
    if (activeJellyfinServer(db))
      list.push({ id: JELLYFIN_ID, name: "Jellyfin", kind: "jellyfin" });
    if (pub()) {
      for (const p of oidcSettings(db)) {
        if (p.enabled) list.push({ id: p.id, name: p.name, kind: "oidc" });
      }
    }
    return list;
  }

  const redirectUri = (id: string) => {
    const url = pub();
    return url ? `${trimSlash(url)}/api/auth/callback/${id}` : null;
  };

  function oidcView(p: OidcSetting) {
    return {
      id: p.id,
      name: p.name,
      issuer: p.issuer,
      clientId: p.clientId,
      hasSecret: Boolean(p.secretSealed),
      newAccounts: p.newAccounts,
      enabled: p.enabled,
      redirectUri: redirectUri(p.id),
      linkedAccounts: count("SELECT count(*) AS n FROM account WHERE provider_id = ?", p.id),
      onlyWayIn: (
        dbs.app.prepare("SELECT user_id AS id FROM account WHERE provider_id = ?").all(p.id) as {
          id: string;
        }[]
      ).filter((r) => otherWaysIn(r.id, p.id) === 0).length,
    };
  }

  function jellyfinView() {
    const s = jellyfinSetting(db);
    return {
      enabled: activeJellyfinServer(db) !== null,
      serverId: s.serverId,
      newAccounts: s.newAccounts,
    };
  }

  function admin() {
    const servers = db
      .select({ id: mediaServers.id, name: mediaServers.name, kind: mediaServers.kind })
      .from(mediaServers)
      .all()
      .filter((s) => s.kind === "jellyfin")
      .map((s) => ({ id: s.id, name: s.name }));
    const url = pub();
    return {
      jellyfin: jellyfinView(),
      servers,
      oidc: oidcSettings(db).map(oidcView),
      // Where a new provider's redirect address starts; null without a public URL.
      callbackBase: url ? `${trimSlash(url)}/api/auth/callback/` : null,
    };
  }

  function putJellyfin(c: { enabled: boolean; serverId?: string; newAccounts?: NewAccounts }) {
    const before = jellyfinSetting(db);
    const serverId = c.serverId ?? before.serverId;
    if (c.enabled) {
      const row = serverId
        ? db.select().from(mediaServers).where(eq(mediaServers.id, serverId)).get()
        : undefined;
      if (row?.kind !== "jellyfin") {
        throw new SignInError(422, "not_a_jellyfin_server", "Choose a connected Jellyfin server");
      }
    }
    const next: JellyfinSetting = {
      enabled: c.enabled,
      serverId: serverId ?? null,
      newAccounts: c.newAccounts ?? before.newAccounts,
    };
    setSetting(db, SETTING_JELLYFIN, next, o.now());
    o.rebuild();
    return jellyfinView();
  }

  /** Reads the provider's discovery document through the outgoing policy; its issuer must match. */
  async function discover(issuer: string) {
    const fail = (why: string) => new SignInError(422, "discovery_failed", why);
    let r: { status: number; text: string };
    try {
      r = await send(
        `${trimSlash(issuer)}/.well-known/openid-configuration`,
        { headers: { accept: "application/json" }, timeoutMs: 10_000, maxBytes: 256 * 1024 },
        policy,
      );
    } catch {
      throw fail("The provider could not be reached from this server");
    }
    if (r.status !== 200) throw fail(`The provider answered ${r.status}`);
    let doc: z.infer<typeof discoveryDocument>;
    try {
      doc = discoveryDocument.parse(JSON.parse(r.text));
    } catch {
      throw fail("The answer is not an OpenID Connect discovery document");
    }
    if (trimSlash(doc.issuer) !== trimSlash(issuer)) {
      throw fail("The provider names a different issuer than the one entered");
    }
    // Better Auth fetches these itself later, outside our policy: refuse here an endpoint that
    // points somewhere the policy would close (this machine, the LAN on a public instance, cloud metadata).
    for (const [name, url] of [
      ["authorization_endpoint", doc.authorization_endpoint],
      ["token_endpoint", doc.token_endpoint],
      ["userinfo_endpoint", doc.userinfo_endpoint],
      ["jwks_uri", doc.jwks_uri],
    ] as const) {
      if (url !== undefined) await checkEndpoint(name, url, fail);
    }
  }

  async function checkEndpoint(
    name: string,
    url: string,
    fail: (why: string) => SignInError,
  ): Promise<void> {
    let host: string;
    try {
      host = checkUrl(url).hostname.replace(/^\[|\]$/g, "");
    } catch (e) {
      throw fail(`${name} is not usable: ${(e as Error).message}`);
    }
    let addresses: string[];
    try {
      addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      throw fail(`${name} names a host that cannot be found`);
    }
    if (!addresses.length || addresses.some((a) => !allowedAddress(a, policy))) {
      throw fail(`${name} points to an address this server may not reach`);
    }
  }

  function needPublicUrl() {
    if (!pub()) {
      throw new SignInError(
        422,
        "public_url_required",
        "Set the server's public address first: providers send people back to it",
      );
    }
  }

  async function createOidc(c: Required<OidcInput>) {
    if (c.enabled) needPublicUrl();
    if (oidcSettings(db).some((p) => p.id === c.id)) {
      throw new SignInError(409, "provider_exists", "A provider with this id exists already");
    }
    const issuer = trimSlash(c.issuer);
    if (c.enabled) await discover(issuer);
    const next: OidcSetting = {
      id: c.id,
      name: c.name,
      issuer,
      clientId: c.clientId,
      secretSealed: encrypt(o.secretKey, c.clientSecret),
      newAccounts: c.newAccounts,
      enabled: c.enabled,
    };
    setSetting(db, SETTING_OIDC, [...oidcSettings(db), next], o.now());
    o.rebuild();
    return oidcView(next);
  }

  async function updateOidc(id: string, c: OidcInput) {
    const list = oidcSettings(db);
    const before = list.find((p) => p.id === id);
    if (!before) throw new SignInError(404, "provider_not_found", "No such provider");
    const next: OidcSetting = {
      ...before,
      ...(c.name !== undefined ? { name: c.name } : {}),
      ...(c.issuer !== undefined ? { issuer: trimSlash(c.issuer) } : {}),
      ...(c.clientId !== undefined ? { clientId: c.clientId } : {}),
      ...(c.clientSecret !== undefined
        ? { secretSealed: encrypt(o.secretKey, c.clientSecret) }
        : {}),
      ...(c.newAccounts !== undefined ? { newAccounts: c.newAccounts } : {}),
      ...(c.enabled !== undefined ? { enabled: c.enabled } : {}),
    };
    if (next.enabled) {
      needPublicUrl();
      if (!before.enabled || next.issuer !== before.issuer) await discover(next.issuer);
    }
    setSetting(
      db,
      SETTING_OIDC,
      list.map((p) => (p.id === id ? next : p)),
      o.now(),
    );
    o.rebuild();
    return oidcView(next);
  }

  function deleteOidc(id: string) {
    const list = oidcSettings(db);
    if (!list.some((p) => p.id === id)) {
      throw new SignInError(404, "provider_not_found", "No such provider");
    }
    setSetting(
      db,
      SETTING_OIDC,
      list.filter((p) => p.id !== id),
      o.now(),
    );
    // The people stay; only this way in goes.
    db.delete(account).where(eq(account.providerId, id)).run();
    o.rebuild();
  }

  /** What a person has to get in with, and what they could add. */
  function methods(userId: string) {
    const rows = db
      .select({ providerId: account.providerId, accountId: account.accountId })
      .from(account)
      .where(eq(account.userId, userId))
      .all()
      .filter((r) => r.providerId !== "credential");
    const oidc = oidcSettings(db);
    const linked = rows.map((r) => {
      if (r.providerId === JELLYFIN_ID) {
        const [serverId, ...rest] = r.accountId.split(":");
        const remoteId = rest.join(":");
        const link = serverId
          ? db
              .select({ name: mediaLinks.remoteName, remote: mediaLinks.remoteUserId })
              .from(mediaLinks)
              .where(and(eq(mediaLinks.serverId, serverId), eq(mediaLinks.userId, userId)))
              .get()
          : undefined;
        return {
          providerId: r.providerId,
          name: "Jellyfin",
          kind: "jellyfin" as const,
          ...(link && link.remote === remoteId ? { label: link.name } : {}),
        };
      }
      return {
        providerId: r.providerId,
        name: oidc.find((p) => p.id === r.providerId)?.name ?? r.providerId,
        kind: "oidc" as const,
      };
    });
    const have = new Set(rows.map((r) => r.providerId));
    return {
      password:
        count(
          "SELECT count(*) AS n FROM account WHERE user_id = ? AND provider_id = 'credential' AND password IS NOT NULL",
          userId,
        ) > 0,
      passkeys: count("SELECT count(*) AS n FROM passkey WHERE user_id = ?", userId),
      linked,
      available: providers().filter((p) => !have.has(p.id)),
    };
  }

  async function linkJellyfin(userId: string, username: string, password: string) {
    const serverId = activeJellyfinServer(db);
    const media = o.media();
    if (!serverId || !media) {
      throw new SignInError(404, "not_enabled", "Sign in with Jellyfin is not switched on");
    }
    let remote: { id: string; name: string };
    try {
      remote = (await media.authenticateByName(serverId, userId, username, password)).remote;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "wrong_credentials") {
        throw new SignInError(401, "wrong_credentials", "Wrong username or password");
      }
      if (code === "too_many_attempts") {
        throw new SignInError(429, "too_many_attempts", "Too many wrong passwords: try later");
      }
      throw new SignInError(502, "jellyfin_unavailable", "The Jellyfin server could not be asked");
    }
    const accountId = `${serverId}:${remote.id}`;
    // One at a time per Jellyfin user, looking again inside, so two links at once cannot both win.
    await exclusive(`${JELLYFIN_ID}:${accountId}`, async () => {
      saveJellyfinLink(userId, accountId);
    });
    await linkForTracking(serverId, userId, remote.id);
    return methods(userId);
  }

  function saveJellyfinLink(userId: string, accountId: string) {
    const owner = db
      .select({ userId: account.userId })
      .from(account)
      .where(and(eq(account.providerId, JELLYFIN_ID), eq(account.accountId, accountId)))
      .get();
    if (owner && owner.userId !== userId) {
      throw new SignInError(409, "already_linked", "That Jellyfin user belongs to someone else");
    }
    if (!owner) {
      // One Jellyfin user per person: a new link replaces an older one.
      db.delete(account)
        .where(and(eq(account.userId, userId), eq(account.providerId, JELLYFIN_ID)))
        .run();
      db.insert(account)
        .values({
          id: randomUUID(),
          accountId,
          providerId: JELLYFIN_ID,
          userId,
          createdAt: new Date(o.now()),
          updatedAt: new Date(o.now()),
        })
        .run();
    }
  }

  function unlink(userId: string, providerId: string) {
    const rows =
      providerId === "credential"
        ? []
        : db
            .select({ id: account.id })
            .from(account)
            .where(and(eq(account.userId, userId), eq(account.providerId, providerId)))
            .all();
    if (!rows.length) throw new SignInError(404, "not_linked", "That sign-in method is not linked");
    if (otherWaysIn(userId, providerId) === 0) {
      throw new SignInError(
        409,
        "last_sign_in",
        "This is your only way in: add a password or a passkey first",
      );
    }
    db.delete(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, providerId)))
      .run();
  }

  return {
    forAuth,
    providers,
    admin,
    putJellyfin,
    createOidc,
    updateOidc,
    deleteOidc,
    methods,
    linkJellyfin,
    unlink,
  };
}

export type SignIn = ReturnType<typeof createSignIn>;
