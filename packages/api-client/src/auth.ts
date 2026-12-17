/**
 * Better Auth's routes sit outside /api/v1 and outside the OpenAPI spec (ADR 0014), so the few
 * calls the app needs are written by hand here, next to the generated client.
 */
export interface AuthError {
  code: string;
  message: string;
}

/** What every call answers with: the data, or the server's error and the HTTP status. */
export type AuthResult<T> = { ok: true; data: T } | { ok: false; error: AuthError; status: number };

export interface AuthOptions {
  /** Defaults to `/api/auth`. Tests and native apps pass an absolute URL. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

async function post<T>(path: string, body: unknown, o: AuthOptions): Promise<AuthResult<T>> {
  const f = o.fetch ?? fetch;
  const res = await f(`${o.baseUrl ?? "/api/auth"}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, data: data as T };
  const e = data as Partial<AuthError>;
  return {
    ok: false,
    status: res.status,
    error: { code: e.code ?? "unknown", message: e.message ?? res.statusText },
  };
}

/** The answer to a successful sign-in. */
export interface SignedIn {
  token: string;
  user: {
    id: string;
    name: string;
    username?: string | null;
    role?: string | null;
    image?: string | null;
  };
}

/** Signs in with a username and password. */
export function signInWithUsername(username: string, password: string, o: AuthOptions = {}) {
  return post<SignedIn>("/sign-in/username", { username, password }, o);
}

/** Signs in with an e-mail address and password. */
export function signInWithEmail(email: string, password: string, o: AuthOptions = {}) {
  return post<SignedIn>("/sign-in/email", { email, password }, o);
}

export interface SignUp {
  name: string;
  username: string;
  email: string;
  password: string;
  /** Where the confirmation link leads after it is opened. */
  callbackURL: string;
}

/** Creates an account; on a public instance the server then sends a confirmation e-mail. */
export function signUp(body: SignUp, o: AuthOptions = {}) {
  return post<{ token: string | null }>("/sign-up/email", body, o);
}

/** Always answers the same, whether or not the address has an account. */
export function requestPasswordReset(email: string, redirectTo: string, o: AuthOptions = {}) {
  return post<{ status: boolean }>("/request-password-reset", { email, redirectTo }, o);
}

export function resetPassword(token: string, newPassword: string, o: AuthOptions = {}) {
  return post<{ status: boolean }>("/reset-password", { token, newPassword }, o);
}

/** The other devices are signed out; this one stays. */
export function changePassword(currentPassword: string, newPassword: string, o: AuthOptions = {}) {
  return post<{ token: string | null }>(
    "/change-password",
    { currentPassword, newPassword, revokeOtherSessions: true },
    o,
  );
}

/** Ends the session on this device. */
export function signOut(o: AuthOptions = {}) {
  return post<{ success: boolean }>("/sign-out", {}, o);
}

/**
 * The signed-in person, or null when there is no session. Only a 401 means "not signed in"; any
 * other failure (a proxy answering 502 during a restart) throws, so the caller keeps what it knew.
 */
export async function getSession(o: AuthOptions = {}) {
  const f = o.fetch ?? fetch;
  const res = await f(`${o.baseUrl ?? "/api/auth"}/get-session`, { credentials: "same-origin" });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`get-session answered ${res.status}`);
  return (await res.json().catch(() => null)) as { user: SignedIn["user"] } | null;
}

async function getJson<T>(path: string, o: AuthOptions): Promise<AuthResult<T>> {
  const f = o.fetch ?? fetch;
  const res = await f(`${o.baseUrl ?? "/api/auth"}${path}`, { credentials: "same-origin" });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, data: data as T };
  const e = data as Partial<AuthError>;
  return {
    ok: false,
    status: res.status,
    error: { code: e.code ?? "unknown", message: e.message ?? res.statusText },
  };
}

/**
 * Passkeys (ADR 0009). The options and the browser's answer are WebAuthn JSON; this client passes
 * them through untouched, and the browser part lives in the app's platform module.
 */
export type WebAuthnJson = Record<string, unknown>;

export interface Passkey {
  id: string;
  name?: string | null;
  createdAt?: string | null;
  deviceType?: string;
  backedUp?: boolean;
}

/**
 * Sends the device's answer back. The options come from `POST /api/v1/account/passkey-options`,
 * which asks for the password first (the plugin's own options route is closed).
 */
export function verifyPasskeyRegistration(
  response: WebAuthnJson,
  name: string,
  o: AuthOptions = {},
) {
  return post<Passkey>("/passkey/verify-registration", { response, name }, o);
}

export function passkeySignInOptions(o: AuthOptions = {}) {
  return getJson<WebAuthnJson>("/passkey/generate-authenticate-options", o);
}

export function verifyPasskeySignIn(response: WebAuthnJson, o: AuthOptions = {}) {
  return post<{ session: unknown }>("/passkey/verify-authentication", { response }, o);
}

/** The passkeys of the signed-in person. */
export function listPasskeys(o: AuthOptions = {}) {
  return getJson<Passkey[]>("/passkey/list-user-passkeys", o);
}

/** Removes one passkey. */
export function deletePasskey(id: string, o: AuthOptions = {}) {
  return post<{ status: boolean }>("/passkey/delete-passkey", { id }, o);
}

/**
 * Sign in with a provider the admin set up (ADR 0009). OIDC goes through Better Auth's social
 * routes: the answer holds the provider's address to follow. Jellyfin is checked by our own server
 * against the Jellyfin server, which never lets the password be kept.
 */
export function signInWithOidc(
  body: { provider: string; inviteToken?: string },
  o: AuthOptions = {},
) {
  return post<{ url?: string; redirect?: boolean }>(
    "/sign-in/social",
    {
      provider: body.provider,
      callbackURL: "/",
      newUserCallbackURL: "/",
      errorCallbackURL: "/sign-in",
      requestSignUp: true,
      ...(body.inviteToken ? { additionalData: { inviteToken: body.inviteToken } } : {}),
    },
    o,
  );
}

export function signInWithJellyfin(
  body: { username: string; password: string; inviteToken?: string; create?: boolean },
  o: AuthOptions = {},
) {
  return post<SignedIn>("/sign-in/jellyfin", body, o);
}

/**
 * Starts linking an OIDC provider to the signed-in person. Our own route checks the person first
 * (their password, when they have one) and answers with the provider's address to follow.
 */
export function linkOidc(
  provider: string,
  body: { password?: string; callbackURL: string; errorCallbackURL?: string },
  o: AuthOptions & { apiBase?: string } = {},
) {
  return v1<{ url: string }>(
    "POST",
    `/account/sign-in-methods/oidc/${encodeURIComponent(provider)}/link`,
    body,
    o,
  );
}

/** An account signed in on this device (quick switching). */
export interface DeviceAccount {
  user: { id: string; name: string; username: string | null; image: string | null };
  /** Switching to it asks for its PIN. */
  hasPin: boolean;
}

async function v1<T>(
  method: string,
  path: string,
  body: unknown,
  o: AuthOptions & { apiBase?: string },
): Promise<AuthResult<T>> {
  const f = o.fetch ?? fetch;
  const res = await f(`${o.apiBase ?? "/api/v1"}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, data: data as T };
  const e = data as { code?: string; title?: string };
  return {
    ok: false,
    status: res.status,
    error: { code: e.code ?? "unknown", message: e.title ?? res.statusText },
  };
}

/** The accounts signed in on this device; empty when the call fails. */
export async function deviceAccounts(o: AuthOptions & { apiBase?: string } = {}) {
  const r = await v1<{ items: DeviceAccount[] }>("GET", "/me/device-accounts", undefined, o);
  return r.ok ? r.data.items : [];
}

/** Makes another account on this device the active one; with its PIN when it has one. */
export function switchAccount(
  userId: string,
  pin?: string,
  o: AuthOptions & { apiBase?: string } = {},
) {
  return v1<unknown>("POST", "/me/switch", { userId, ...(pin ? { pin } : {}) }, o);
}

/** Signs one account on this device out; the others stay. */
export function signOutDeviceAccount(userId: string, o: AuthOptions & { apiBase?: string } = {}) {
  return v1<unknown>("POST", `/me/device-accounts/${encodeURIComponent(userId)}/sign-out`, {}, o);
}

/**
 * A PIN of 4 to 8 digits for switching to me on a shared device, or null for none. Changing or
 * removing an existing one needs `proof`: the current PIN or the account password.
 */
export function setSwitchPin(
  pin: string | null,
  proof: { currentPin?: string; password?: string } = {},
  o: AuthOptions & { apiBase?: string } = {},
) {
  return v1<{ hasSwitchPin: boolean }>("PUT", "/me/switch-pin", { pin, ...proof }, o);
}

/** My profile photo: the bytes of a square image the app made; answers with its address. */
export async function uploadAvatar(
  photo: Blob,
  o: AuthOptions & { apiBase?: string } = {},
): Promise<AuthResult<{ image: string }>> {
  const f = o.fetch ?? fetch;
  const res = await f(`${o.apiBase ?? "/api/v1"}/me/avatar`, {
    method: "PUT",
    headers: { "content-type": photo.type || "application/octet-stream" },
    body: photo,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, data: data as { image: string } };
  const e = data as { code?: string; title?: string };
  return {
    ok: false,
    status: res.status,
    error: { code: e.code ?? "unknown", message: e.title ?? res.statusText },
  };
}

/** Removes my profile photo; true when it worked. */
export async function removeAvatar(o: AuthOptions & { apiBase?: string } = {}) {
  const f = o.fetch ?? fetch;
  const res = await f(`${o.apiBase ?? "/api/v1"}/me/avatar`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  return res.ok;
}
