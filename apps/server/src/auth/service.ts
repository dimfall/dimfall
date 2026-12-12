import { and, eq, gt, lt, or, sql } from "drizzle-orm";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import { accountDeletions, user } from "../db/schema/app.ts";
import type { outgoing } from "../http/outgoing.ts";
import type { MediaServers } from "../integrations/mediaservers.ts";
import type { Mailer } from "../mail/mailer.ts";
import { deleteSetting, getSetting, publicUrl, setSetting } from "../settings.ts";
import { type Auth, createAuth, isAdminRole } from "./auth.ts";
import { generateSetupCode, hashSetupCode, verifySetupCode } from "./setup-code.ts";
import { createSignIn } from "./sign-in.ts";

const SETUP_CODE_HASH = "setupCodeHash";
const SETUP_COMPLETED_AT = "setupCompletedAt";
const SIGNUP_OPEN = "signupOpen";
const SIGNUP_CAP = "signupMaxAccounts";
const DAY = 86_400_000;
/** Unconfirmed accounts count against the cap this long, and are kept this long. */
const UNCONFIRMED_COUNTS_MS = 2 * DAY;
const UNCONFIRMED_KEPT_MS = 7 * DAY;

/** Why sign-up is not open. */
export type SignupClosed = "invite" | "setup" | "unavailable" | "closed" | "full";

export interface AuthServiceOptions {
  config: Config;
  dbs: Databases;
  secretKey: Buffer;
  /** Where the setup code goes; the installer and the container log show it. */
  log?: (line: string) => void;
  now?: () => number;
  mailer?: Mailer | null;
  /** Outgoing requests of the provider check; tests inject a fake. */
  send?: typeof outgoing;
}

/**
 * Holds the current Better Auth instance (rebuilt when the public URL changes) and the
 * self-hosted setup state (ADR 0009).
 */
export function createAuthService(opts: AuthServiceOptions) {
  const { config, dbs, secretKey } = opts;
  const log = opts.log ?? ((line: string) => console.log(line));
  const now = opts.now ?? Date.now;
  // The media servers are built after this, so sign-in with Jellyfin reaches them through here.
  let media: MediaServers | undefined;
  const signIn = createSignIn({
    config,
    dbs,
    secretKey,
    now,
    log,
    send: opts.send,
    rebuild: () => {
      auth = build();
    },
    media: () => media,
  });
  const build = () =>
    createAuth({
      signIn: signIn.forAuth(),
      config,
      db: dbs.appDb,
      secretKey,
      publicUrl: publicUrl(dbs.appDb, config).value,
      // Links in mails must point at our own address, never at whatever Host a request names, so
      // without a known public address there is no mail at all.
      mailer: publicUrl(dbs.appDb, config).value ? (opts.mailer ?? null) : null,
      log,
      now,
      // Signing in again within the grace period saves an account on a public instance that asked to be deleted.
      onSession: (id) => {
        dbs.appDb.delete(accountDeletions).where(eq(accountDeletions.userId, id)).run();
      },
    });
  let auth: Auth = build();

  /** IDs of all admins (role lists like `admin,member` included). */
  function adminIds(): string[] {
    return dbs.appDb
      .select({ id: user.id, role: user.role })
      .from(user)
      .all()
      .filter((u) => isAdminRole(u.role))
      .map((u) => u.id);
  }

  /** Admins that are not about to be deleted: the ones that count as "the last admin". */
  function activeAdminIds(): string[] {
    const leaving = new Set(
      dbs.appDb
        .select({ id: accountDeletions.userId })
        .from(accountDeletions)
        .all()
        .map((r) => r.id),
    );
    return adminIds().filter((id) => !leaving.has(id));
  }

  /**
   * Never completed, and no admin yet. Self-hosted: the wizard makes the admin. Public instance: it makes the
   * operator account, before anyone can sign up (ADR 0009). Once setup is done the wizard never
   * reopens; a lost admin account is recovered with `reset-admin` (engineering §3).
   */
  function setupRequired(): boolean {
    if (getSetting(dbs.appDb, SETUP_COMPLETED_AT) !== undefined) return false;
    return adminIds().length === 0;
  }

  /** A fresh code on every start while setup is pending, so the newest log line is the valid one. */
  function issueSetupCodeIfNeeded(): string | undefined {
    if (!setupRequired()) return undefined;
    const code = generateSetupCode();
    setSetting(dbs.appDb, SETUP_CODE_HASH, hashSetupCode(code), now());
    const account = config.MODE === "public" ? "operator account" : "admin account";
    log(`Setup code: ${code}  (enter it in the setup wizard to create the ${account})`);
    return code;
  }

  function checkSetupCode(input: string): boolean {
    const stored = getSetting<string>(dbs.appDb, SETUP_CODE_HASH);
    return stored !== undefined && verifySetupCode(input, stored);
  }

  function completeSetup() {
    deleteSetting(dbs.appDb, SETUP_CODE_HASH);
    setSetting(dbs.appDb, SETUP_COMPLETED_AT, now(), now());
  }

  const mailReady = () => Boolean(opts.mailer && publicUrl(dbs.appDb, config).value);

  /**
   * Accounts that count against the cap: everyone but the operator (admins), and of the unconfirmed
   * ones only those from the last two days, so typos and bots do not fill it for good.
   */
  function memberCount(): number {
    const recent = now() - UNCONFIRMED_COUNTS_MS;
    const row = dbs.appDb
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(user)
      .where(
        and(
          sql`(',' || coalesce(${user.role}, '') || ',') NOT LIKE '%,admin,%'`,
          or(eq(user.emailVerified, true), gt(user.createdAt, new Date(recent))),
        ),
      )
      .get();
    return row?.n ?? 0;
  }

  function signupSettings() {
    // -1 stands for "no cap": a stored setting cannot be null.
    const stored = getSetting<number>(dbs.appDb, SIGNUP_CAP);
    return {
      open: getSetting<boolean>(dbs.appDb, SIGNUP_OPEN) ?? true,
      maxAccounts:
        stored === undefined ? (config.MAX_ACCOUNTS ?? null) : stored < 0 ? null : stored,
      accounts: memberCount(),
    };
  }

  function setSignup(change: {
    open?: boolean | undefined;
    maxAccounts?: number | null | undefined;
  }) {
    if (change.open !== undefined) setSetting(dbs.appDb, SIGNUP_OPEN, change.open, now());
    if (change.maxAccounts !== undefined)
      setSetting(dbs.appDb, SIGNUP_CAP, change.maxAccounts ?? -1, now());
    return signupSettings();
  }

  /** Sign-ups still being handled: counted against the cap so parallel ones cannot pass it. */
  let pending = 0;

  /**
   * Whether someone can sign up now, and if not, why: self-hosted takes invites only, a public instance needs
   * its operator account and e-mail first, and then follows the operator's switch and cap.
   */
  function signupStatus(): { open: boolean; reason: SignupClosed | null } {
    if (config.MODE !== "public") return { open: false, reason: "invite" };
    if (setupRequired()) return { open: false, reason: "setup" };
    if (!mailReady()) return { open: false, reason: "unavailable" };
    const s = signupSettings();
    if (!s.open) return { open: false, reason: "closed" };
    if (s.maxAccounts !== null && s.accounts + pending >= s.maxAccounts)
      return { open: false, reason: "full" };
    return { open: true, reason: null };
  }

  /** Holds a place for one sign-up while it runs; returns the reason when there is none. */
  function reserveSignup(): { release: () => void } | { reason: SignupClosed } {
    const s = signupStatus();
    if (s.reason) return { reason: s.reason };
    pending += 1;
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        pending -= 1;
      },
    };
  }

  /** Public instance: accounts never confirmed are removed after a week (they hold a name and an address). */
  function purgeUnconfirmed(): number {
    if (config.MODE !== "public") return 0;
    const res = dbs.appDb
      .delete(user)
      .where(
        and(
          eq(user.emailVerified, false),
          sql`(',' || coalesce(${user.role}, '') || ',') NOT LIKE '%,admin,%'`,
          lt(user.createdAt, new Date(now() - UNCONFIRMED_KEPT_MS)),
        ),
      )
      .run();
    return Number(res.changes ?? 0);
  }

  return {
    signupStatus,
    signupSettings,
    setSignup,
    reserveSignup,
    purgeUnconfirmed,
    hasMail: mailReady,
    get auth() {
      return auth;
    },
    rebuild() {
      auth = build();
    },
    /** Sign in with Jellyfin and OIDC (brief sso-server). */
    signIn,
    bindMedia(m: MediaServers | undefined) {
      media = m;
    },
    setupRequired,
    adminIds,
    activeAdminIds,
    issueSetupCodeIfNeeded,
    checkSetupCode,
    completeSetup,
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
