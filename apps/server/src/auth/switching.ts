import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Databases } from "../db/open.ts";
import { userPreferences } from "../db/schema/app.ts";
import type { AuthService } from "./service.ts";

/** Wrong PINs for one account before it waits. */
const MAX_TRIES = 5;
const WAIT_MS = 15 * 60_000;

/** A refused account switch, with a stable code. */
export class SwitchFail extends Error {
  readonly code: "no_such_account" | "pin_required" | "pin_wrong" | "pin_locked" | "bad_pin";
  constructor(code: SwitchFail["code"]) {
    super(code);
    this.code = code;
  }
}

const hash = (pin: string, salt = randomBytes(16).toString("base64url")) =>
  `${salt}:${scryptSync(pin, salt, 32).toString("base64url")}`;

function matches(pin: string, stored: string): boolean {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const got = Buffer.from(hash(pin, salt).split(":")[1] ?? "", "base64url");
  const want = Buffer.from(expected, "base64url");
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * Quick user switching with an optional PIN: the accounts signed in on this device,
 * and switching to one, which asks for its PIN when it has one. Better Auth's own switch route is
 * closed, so this is the way to switch. The PIN keeps family members apart on a shared tablet; it
 * is not meant to stop someone who can read the device's cookies.
 */
export function createSwitching(o: {
  dbs: Databases;
  authService: AuthService;
  now: () => number;
}) {
  const app = o.dbs.appDb;
  const tries = new Map<string, { count: number; since: number }>();

  const pinOf = (userId: string) =>
    app
      .select({ pin: userPreferences.switchPinHash })
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .get()?.pin ?? null;

  function setPin(userId: string, pin: string | null) {
    if (pin !== null && !/^\d{4,8}$/.test(pin)) throw new SwitchFail("bad_pin");
    const value = pin === null ? null : hash(pin);
    const t = o.now();
    app
      .insert(userPreferences)
      .values({ userId, switchPinHash: value, updatedAt: t })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { switchPinHash: value } })
      .run();
    tries.delete(userId);
  }

  /** Counts a wrong PIN against the account; five lock it for a quarter of an hour. */
  function checkPin(userId: string, stored: string, pin: string) {
    const t = tries.get(userId);
    if (t && t.count >= MAX_TRIES && o.now() - t.since < WAIT_MS) {
      throw new SwitchFail("pin_locked");
    }
    if (!matches(pin, stored)) {
      const fresh = !t || o.now() - t.since >= WAIT_MS;
      tries.set(userId, {
        count: fresh ? 1 : (t?.count ?? 0) + 1,
        since: fresh ? o.now() : (t?.since ?? o.now()),
      });
      throw new SwitchFail("pin_wrong");
    }
    tries.delete(userId);
  }

  /** Whether this is the account's PIN (the same counting as switching); false when it has none. */
  function verifyPin(userId: string, pin: string): boolean {
    const stored = pinOf(userId);
    if (!stored) return false;
    checkPin(userId, stored, pin);
    return true;
  }

  async function sessions(headers: Headers) {
    return o.authService.auth.api.listDeviceSessions({ headers });
  }

  /** The accounts here, without their session tokens: those stay in the device's cookies. */
  async function accounts(headers: Headers) {
    const list = await sessions(headers);
    return list.map((s) => ({
      user: {
        id: s.user.id,
        name: s.user.name,
        username: (s.user as { username?: string | null }).username ?? null,
        image: s.user.image ?? null,
      },
      hasPin: pinOf(s.user.id) !== null,
    }));
  }

  /** Makes another account here the active one; answers with the cookies to set. */
  async function switchTo(headers: Headers, userId: string, pin?: string) {
    const target = (await sessions(headers)).find((s) => s.user.id === userId);
    if (!target) throw new SwitchFail("no_such_account");
    const token = target.session.token;
    const stored = pinOf(target.user.id);
    if (stored) {
      if (pin === undefined) throw new SwitchFail("pin_required");
      checkPin(target.user.id, stored, pin);
    }
    const res = await o.authService.auth.api.setActiveSession({
      body: { sessionToken: token },
      headers,
      asResponse: true,
    });
    // Only the cookies go back: the body and the bearer header would put the token in the page.
    const out = new Response(null, { status: res.ok ? 204 : res.status });
    for (const c of res.headers.getSetCookie()) out.headers.append("set-cookie", c);
    return out;
  }

  /** Signs one account on this device out; the others stay. */
  async function signOut(headers: Headers, userId: string) {
    const target = (await sessions(headers)).find((s) => s.user.id === userId);
    if (!target) throw new SwitchFail("no_such_account");
    await o.authService.auth.api.revokeDeviceSession({
      body: { sessionToken: target.session.token },
      headers,
    });
  }

  return {
    setPin,
    hasPin: (userId: string) => pinOf(userId) !== null,
    verifyPin,
    accounts,
    switchTo,
    signOut,
  };
}

export type Switching = ReturnType<typeof createSwitching>;
