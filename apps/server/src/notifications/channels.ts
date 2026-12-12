// Delivery channels besides web push: ntfy, e-mail and webhooks, with their stored settings.

import { createHmac } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { isAdminRole, NO_EMAIL_DOMAIN } from "../auth/auth.ts";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import { notificationChannels, user } from "../db/schema/app.ts";
import { checkUrl, type OutgoingPolicy, outgoing } from "../http/outgoing.ts";
import type { Mailer } from "../mail/mailer.ts";
import { decrypt, encrypt } from "../secret-key.ts";
import { memberLocalAddresses, publicUrl } from "../settings.ts";

/** The channels a person can switch on. */
export type ChannelKind = "ntfy" | "email" | "webhook";

/** Where to send to an ntfy topic. */
export interface NtfyConfig {
  server: string;
  topic: string;
  token?: string | undefined;
}
/** The address a webhook is posted to, and the optional signing secret. */
export interface WebhookConfig {
  url: string;
  secret?: string | undefined;
}
type Config_ = { ntfy: NtfyConfig; email: Record<string, never>; webhook: WebhookConfig };

/** What a channel is asked to deliver. */
export interface ChannelMessage {
  title: string;
  body: string;
  /** A path in the app, like /title/tv:1. */
  url: string;
}

/** The settings for a channel do not pass validation. */
export class ChannelInvalid extends Error {}

/** The receiver answered, but not with success. */
class ChannelHttp extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`answered HTTP ${status}`);
    this.status = status;
  }
}

const TOPIC = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The other ways notifications reach someone: ntfy, e-mail and a webhook, next to web
 * push and always next to the in-app list. Addresses people type in are checked when saved and
 * reached only under the outgoing policy (engineering §7.2).
 */
export function createChannels(o: {
  dbs: Databases;
  config: Config;
  secretKey: Buffer;
  mailer?: Mailer | null | undefined;
  now: () => number;
  log?: ((line: string) => void) | undefined;
  /** Tests send through their own function instead of the network. */
  send?: typeof outgoing;
}) {
  const app = o.dbs.appDb;
  const send = o.send ?? outgoing;
  /**
   * Admins follow the instance's outgoing policy. A member's addresses may not reach the LAN or this
   * machine unless the admin allows it (engineering §7.2): they are typed in by someone who does not
   * run the server.
   */
  const policyFor = (userId: string): OutgoingPolicy => {
    const role = app.select({ role: user.role }).from(user).where(eq(user.id, userId)).get()?.role;
    return {
      publicInstance: o.config.MODE === "public",
      allowLoopback: o.config.ALLOW_LOOPBACK_URLS,
      ...(isAdminRole(role) || memberLocalAddresses(app) ? {} : { allowPrivate: false }),
    };
  };
  const log = o.log ?? (() => {});

  const emailOf = (userId: string) => {
    const u = app
      .select({ email: user.email, verified: user.emailVerified })
      .from(user)
      .where(eq(user.id, userId))
      .get();
    if (!u?.email || u.email.endsWith(`@${NO_EMAIL_DOMAIN}`)) return null;
    return u.email;
  };

  function rows(userId: string) {
    return app
      .select()
      .from(notificationChannels)
      .where(eq(notificationChannels.userId, userId))
      .all();
  }

  function configOf<K extends ChannelKind>(r: { sealed: string }): Config_[K] | null {
    try {
      return JSON.parse(decrypt(o.secretKey, r.sealed)) as Config_[K];
    } catch {
      return null;
    }
  }

  /** What the settings screen shows: never a token or secret, only whether there is one. */
  function list(userId: string) {
    const mine = new Map(rows(userId).map((r) => [r.kind, r]));
    const ntfy = mine.get("ntfy");
    const hook = mine.get("webhook");
    const n = ntfy ? configOf<"ntfy">(ntfy) : null;
    const w = hook ? configOf<"webhook">(hook) : null;
    const status = (r: typeof ntfy) => ({
      lastSentAt: r?.lastSentAt ?? null,
      lastError: r?.lastError ?? null,
    });
    return {
      email: {
        available: Boolean(o.mailer) && emailOf(userId) !== null,
        enabled: mine.has("email"),
        ...status(mine.get("email")),
      },
      ntfy: {
        enabled: Boolean(n),
        server: n?.server ?? null,
        topic: n?.topic ?? null,
        hasToken: Boolean(n?.token),
        ...status(ntfy),
      },
      webhook: {
        enabled: Boolean(w),
        url: w?.url ?? null,
        hasSecret: Boolean(w?.secret),
        ...status(hook),
      },
    };
  }

  function validate(kind: ChannelKind, c: unknown): Config_[ChannelKind] {
    if (kind === "email") return {};
    if (kind === "ntfy") {
      const n = c as NtfyConfig;
      try {
        checkUrl(typeof n.server === "string" ? n.server : "");
      } catch (e) {
        throw new ChannelInvalid((e as Error).message);
      }
      if (typeof n.topic !== "string" || !TOPIC.test(n.topic)) {
        throw new ChannelInvalid("A topic of letters, digits, - and _");
      }
      return { server: n.server.replace(/\/+$/, ""), topic: n.topic, token: n.token || undefined };
    }
    const w = c as WebhookConfig;
    try {
      checkUrl(typeof w.url === "string" ? w.url : "");
    } catch (e) {
      throw new ChannelInvalid((e as Error).message);
    }
    return { url: w.url, secret: w.secret || undefined };
  }

  function set(userId: string, kind: ChannelKind, c: unknown) {
    if (kind === "email" && (!o.mailer || !emailOf(userId))) {
      throw new ChannelInvalid("E-mail needs an address on the account and e-mail on the server");
    }
    const t = o.now();
    const sealed = encrypt(o.secretKey, JSON.stringify(validate(kind, c)));
    app
      .insert(notificationChannels)
      .values({ userId, kind, sealed, createdAt: t, updatedAt: t })
      .onConflictDoUpdate({
        target: [notificationChannels.userId, notificationChannels.kind],
        set: { sealed, updatedAt: t, lastError: null },
      })
      .run();
    return list(userId);
  }

  function remove(userId: string, kind: ChannelKind) {
    app
      .delete(notificationChannels)
      .where(and(eq(notificationChannels.userId, userId), eq(notificationChannels.kind, kind)))
      .run();
    return list(userId);
  }

  const any = (userId: string) => rows(userId).length > 0;

  const absolute = (path: string) => {
    const base = publicUrl(app, o.config).value;
    return base ? new URL(path, base).toString() : path;
  };

  async function sendOne(
    userId: string,
    kind: ChannelKind,
    c: Config_[ChannelKind],
    m: ChannelMessage,
  ): Promise<void> {
    const link = absolute(m.url);
    if (kind === "email") {
      const to = emailOf(userId);
      if (!o.mailer || !to) throw new Error("E-mail is not available");
      await o.mailer.send({ to, subject: m.title, text: `${m.body}\n\n${link}` });
      return;
    }
    if (kind === "ntfy") {
      const n = c as NtfyConfig;
      const r = await send(
        `${n.server}/${n.topic}`,
        {
          body: m.body,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            // HTTP headers are latin-1: ntfy reads an RFC 2047 title for anything else.
            title: `=?UTF-8?B?${Buffer.from(m.title).toString("base64")}?=`,
            ...(link.startsWith("http") ? { click: link } : {}),
            tags: "tv",
            ...(n.token ? { authorization: `Bearer ${n.token}` } : {}),
          },
        },
        policyFor(userId),
      );
      if (r.status >= 300) throw new ChannelHttp(r.status);
      return;
    }
    const w = c as WebhookConfig;
    const body = JSON.stringify({
      event: "notification",
      title: m.title,
      body: m.body,
      url: link,
      sentAt: new Date(o.now()).toISOString(),
    });
    const r = await send(
      w.url,
      {
        body,
        headers: {
          "content-type": "application/json",
          // With a secret, the receiver can check the message came from here.
          ...(w.secret
            ? {
                "x-dimfall-signature": `sha256=${createHmac("sha256", w.secret).update(body).digest("hex")}`,
              }
            : {}),
        },
      },
      policyFor(userId),
    );
    if (r.status >= 300) throw new ChannelHttp(r.status);
  }

  /** Sends to every channel I set; a failure is noted on that channel and does not stop others. */
  async function sendAll(userId: string, m: ChannelMessage, only?: ChannelKind): Promise<number> {
    let sent = 0;
    for (const r of rows(userId)) {
      if (only && r.kind !== only) continue;
      const c = configOf(r);
      if (!c) continue;
      let error: string | null = null;
      try {
        await sendOne(userId, r.kind, c, m);
        sent += 1;
      } catch (e) {
        // Only a status or "could not be reached": a raw error would let a member probe the
        // network behind the server (which port is open, what a name resolves to).
        error =
          r.kind === "email"
            ? "The e-mail could not be sent"
            : e instanceof ChannelHttp
              ? `The address answered HTTP ${e.status}`
              : "The address could not be reached";
        log(`A notification to ${r.kind} failed`);
      }
      app
        .update(notificationChannels)
        .set(error ? { lastError: error } : { lastSentAt: o.now(), lastError: null })
        .where(and(eq(notificationChannels.userId, userId), eq(notificationChannels.kind, r.kind)))
        .run();
    }
    return sent;
  }

  return { list, set, remove, any, sendAll };
}

export type Channels = ReturnType<typeof createChannels>;
