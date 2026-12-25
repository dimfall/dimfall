import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";

/**
 * Web push without a library (ADR 0018): message encryption per RFC 8291 (aes128gcm, RFC 8188)
 * and VAPID per RFC 8292, on `node:crypto`. Keys and endpoints are base64url as browsers give
 * them.
 */

const RECORD_SIZE = 4096;
/** Header (86 bytes), the padding delimiter and the GCM tag must fit in one record. */
const MAX_PAYLOAD = RECORD_SIZE - 86 - 1 - 16;
const b64 = (s: string) => Buffer.from(s, "base64url");

/** The instance's VAPID key pair. */
export interface VapidKeys {
  /** Uncompressed P-256 point, 65 bytes, base64url: the `applicationServerKey` of the browser. */
  publicKey: string;
  /** The private scalar `d`, 32 bytes, base64url. */
  privateKey: string;
}

/** Makes a new VAPID key pair. */
export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  // getPrivateKey() drops leading zero bytes; the scalar is always 32 bytes.
  const d = ecdh.getPrivateKey();
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    privateKey: Buffer.concat([Buffer.alloc(32 - d.length), d]).toString("base64url"),
  };
}

/** Whether a browser key is a real P-256 point (an ECDH with it would succeed). */
export function isValidP256Point(key: string): boolean {
  try {
    const probe = createECDH("prime256v1");
    probe.generateKeys();
    probe.computeSecret(b64(key));
    return true;
  } catch {
    return false;
  }
}

const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, length: number) =>
  Buffer.from(hkdfSync("sha256", ikm, salt, info, length));

/** What the message encryption needs: the payload and the subscription's keys. */
export interface EncryptInput {
  payload: Buffer;
  /** The subscription's `p256dh` key. */
  uaPublic: string;
  /** The subscription's `auth` secret. */
  authSecret: string;
  /** Tests only: a fixed sender key and salt (RFC 8291 Appendix A). */
  senderPrivate?: string;
  salt?: Buffer;
}

/** The encrypted body of one push message: header, then one aes128gcm record. */
export function encryptPayload(i: EncryptInput): Buffer {
  if (i.payload.length > MAX_PAYLOAD) throw new Error("Push payload too large for one record");
  const sender = createECDH("prime256v1");
  if (i.senderPrivate) sender.setPrivateKey(b64(i.senderPrivate));
  else sender.generateKeys();
  const asPublic = sender.getPublicKey();
  const uaPublic = b64(i.uaPublic);
  const salt = i.salt ?? randomBytes(16);

  const ecdhSecret = sender.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hkdf(b64(i.authSecret), ecdhSecret, keyInfo, 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  // One record, so the last-record delimiter 0x02 and no further padding.
  const body = Buffer.concat([
    cipher.update(Buffer.concat([i.payload, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** The signing key from the stored scalar (its public point is derived, never trusted). */
function privateKeyOf(keys: VapidKeys) {
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(b64(keys.privateKey));
  const pub = ecdh.getPublicKey();
  return createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: pub.subarray(1, 33).toString("base64url"),
      y: pub.subarray(33).toString("base64url"),
    },
    format: "jwk",
  });
}

const VAPID_LIFETIME_S = 12 * 3600;

/** `Authorization: vapid t=<JWT>, k=<public key>` for one push service (RFC 8292). */
export function vapidAuthorization(o: {
  endpoint: string;
  /** A `mailto:` or `https:` contact for the push service; the instance's address. */
  subject: string;
  keys: VapidKeys;
  now: number;
}): string {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const head = enc({ typ: "JWT", alg: "ES256" });
  const claims = enc({
    aud: new URL(o.endpoint).origin,
    exp: Math.floor(o.now / 1000) + VAPID_LIFETIME_S,
    sub: o.subject,
  });
  const signature = sign("sha256", Buffer.from(`${head}.${claims}`), {
    key: privateKeyOf(o.keys),
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `vapid t=${head}.${claims}.${signature}, k=${o.keys.publicKey}`;
}

/**
 * The server only ever calls the browsers' own push services (ADR 0018). The endpoint comes from
 * the browser, so it is user input: anything else would turn push into a way to make the server
 * send requests elsewhere (engineering §7.2).
 */
const PUSH_HOSTS = [
  { exact: "fcm.googleapis.com" },
  { exact: "android.googleapis.com" },
  { exact: "push.services.mozilla.com" },
  { suffix: ".push.services.mozilla.com" },
  { exact: "web.push.apple.com" },
  { suffix: ".push.apple.com" },
  { suffix: ".notify.windows.com" },
];

/**
 * True when the endpoint belongs to a known push service, so we do not post to arbitrary hosts.
 */
export function allowedPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) {
    return false;
  }
  const host = u.hostname.toLowerCase();
  return PUSH_HOSTS.some((h) => ("exact" in h ? host === h.exact : host.endsWith(h.suffix)));
}

/** A browser's push subscription. */
export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** `sent`; `gone` when the subscription no longer exists (delete it); `failed` otherwise. */
export type PushResult = "sent" | "gone" | "failed";

/** Encrypts and sends one push message. */
export async function sendPush(o: {
  subscription: PushSubscriptionKeys;
  payload: unknown;
  vapid: VapidKeys;
  subject: string;
  now: number;
  fetch?: typeof fetch;
  /** Seconds the push service keeps an undelivered message. */
  ttl?: number;
  timeoutMs?: number;
  /** Why it failed, for the log: the push service's host and its answer, never the address. */
  onFailure?: (why: string) => void;
}): Promise<PushResult> {
  if (!allowedPushEndpoint(o.subscription.endpoint)) return "gone";
  const f = o.fetch ?? globalThis.fetch;
  const { host } = new URL(o.subscription.endpoint);
  let body: Buffer;
  try {
    body = encryptPayload({
      payload: Buffer.from(JSON.stringify(o.payload)),
      uaPublic: o.subscription.p256dh,
      authSecret: o.subscription.auth,
    });
  } catch {
    // Keys no browser could have made: the subscription is useless.
    return "gone";
  }
  try {
    const res = await f(o.subscription.endpoint, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
      headers: {
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(o.ttl ?? 86_400),
        urgency: "normal",
        authorization: vapidAuthorization({
          endpoint: o.subscription.endpoint,
          subject: o.subject,
          keys: o.vapid,
          now: o.now,
        }),
      },
      body: new Uint8Array(body),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    if (res.status >= 200 && res.status < 300) return "sent";
    const reason = res.headers.get("x-wns-error-description");
    o.onFailure?.(`${host} answered ${res.status}${reason ? ` (${reason.slice(0, 120)})` : ""}`);
    return "failed";
  } catch (e) {
    const cause = (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).name;
    o.onFailure?.(`${host} could not be reached (${cause})`);
    return "failed";
  }
}
