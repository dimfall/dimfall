import { createPublicKey, verify } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
  allowedPushEndpoint,
  encryptPayload,
  generateVapidKeys,
  isValidP256Point,
  sendPush,
  vapidAuthorization,
} from "../src/notifications/webpush.ts";

const b64 = (s: string) => Buffer.from(s.replace(/\s+/g, ""), "base64url");

/** RFC 8291 Appendix A. */
const rfc = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  header:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z 9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz AC8wEqKK6PBru3jl7A8",
  ciphertext: "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrd irN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs bI_0LpXMuGvnzQ",
};

describe("message encryption (RFC 8291, aes128gcm)", () => {
  test("matches the RFC's worked example byte for byte", () => {
    const body = encryptPayload({
      payload: Buffer.from(rfc.plaintext),
      uaPublic: rfc.uaPublic,
      authSecret: rfc.auth,
      senderPrivate: rfc.asPrivate,
      salt: b64(rfc.salt),
    });
    expect(body.subarray(0, 86)).toEqual(b64(rfc.header));
    expect(body.subarray(86)).toEqual(b64(rfc.ciphertext));
  });

  test("a fresh key and salt every time when none are given", () => {
    const a = encryptPayload({
      payload: Buffer.from("x"),
      uaPublic: rfc.uaPublic,
      authSecret: rfc.auth,
    });
    const b = encryptPayload({
      payload: Buffer.from("x"),
      uaPublic: rfc.uaPublic,
      authSecret: rfc.auth,
    });
    expect(a.subarray(0, 16)).not.toEqual(b.subarray(0, 16));
    expect(a.subarray(21, 86)).not.toEqual(b.subarray(21, 86));
  });

  test("a payload too large for one record is refused", () => {
    expect(() =>
      encryptPayload({ payload: Buffer.alloc(4000), uaPublic: rfc.uaPublic, authSecret: rfc.auth }),
    ).toThrow();
  });
});

describe("VAPID (RFC 8292)", () => {
  test("keys: a 65-byte uncompressed public key and a private key that can sign", () => {
    const k = generateVapidKeys();
    expect(b64(k.publicKey)).toHaveLength(65);
    expect(b64(k.publicKey)[0]).toBe(4);
    expect(b64(k.privateKey)).toHaveLength(32);
  });

  test("the header carries a signed ES256 token for the push service's origin and the key", () => {
    const k = generateVapidKeys();
    const now = Date.UTC(2026, 9, 18, 12);
    const header = vapidAuthorization({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      subject: "https://tv.example.com",
      keys: k,
      now,
    });
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(m?.[2]).toBe(k.publicKey);
    const [h, c, s] = (m?.[1] ?? "").split(".");
    expect(JSON.parse(Buffer.from(h as string, "base64url").toString())).toEqual({
      typ: "JWT",
      alg: "ES256",
    });
    const claims = JSON.parse(Buffer.from(c as string, "base64url").toString());
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    expect(claims.sub).toBe("https://tv.example.com");
    expect(claims.exp).toBe(Math.floor(now / 1000) + 12 * 3600);
    const raw = b64(k.publicKey);
    const pub = createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: raw.subarray(1, 33).toString("base64url"),
        y: raw.subarray(33).toString("base64url"),
      },
      format: "jwk",
    });
    const ok = verify(
      "sha256",
      Buffer.from(`${h}.${c}`),
      { key: pub, dsaEncoding: "ieee-p1363" },
      b64(s as string),
    );
    expect(ok).toBe(true);
  });
});

describe("where the server will send push messages", () => {
  test("only to the push services of the browsers, over https", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/x",
      "https://updates.push.services.mozilla.com/wpush/v2/x",
      "https://web.push.apple.com/QAbc",
      "https://wns2-db5p.notify.windows.com/w/?token=x",
    ]) {
      expect(allowedPushEndpoint(ok), ok).toBe(true);
    }
    for (const bad of [
      "http://fcm.googleapis.com/fcm/send/x",
      "https://169.254.169.254/latest",
      "https://localhost/x",
      "https://192.168.1.10/push",
      "https://evil.example.com/fcm.googleapis.com",
      "https://fcm.googleapis.com.evil.example/x",
      "https://user:pw@fcm.googleapis.com/x",
      "not a url",
    ]) {
      expect(allowedPushEndpoint(bad), bad).toBe(false);
    }
  });
});

describe("sending", () => {
  const sub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    p256dh: rfc.uaPublic,
    auth: rfc.auth,
  };

  test("one encrypted POST with the right headers; 201 is delivered", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(null, { status: 201 });
    }) as unknown as typeof globalThis.fetch;
    const r = await sendPush({
      subscription: sub,
      payload: { title: "Hi" },
      vapid: generateVapidKeys(),
      subject: "https://tv.example.com",
      fetch,
      now: Date.now(),
    });
    expect(r).toBe("sent");
    const h = seen[0]?.init.headers as Record<string, string>;
    expect(seen[0]?.url).toBe(sub.endpoint);
    expect(seen[0]?.init.method).toBe("POST");
    expect(seen[0]?.init.redirect).toBe("manual");
    expect(h["content-encoding"]).toBe("aes128gcm");
    expect(h["content-type"]).toBe("application/octet-stream");
    expect(h.ttl).toBe("86400");
    expect(h.urgency).toBe("normal");
    expect(h.authorization).toMatch(/^vapid t=/);
  });

  test("404 and 410 mean the subscription is gone; other failures are errors", async () => {
    const answer = (status: number) =>
      (async () => new Response(null, { status })) as unknown as typeof globalThis.fetch;
    const base = {
      subscription: sub,
      payload: {},
      vapid: generateVapidKeys(),
      subject: "mailto:a@b.c",
      now: Date.now(),
    };
    expect(await sendPush({ ...base, fetch: answer(410) })).toBe("gone");
    expect(await sendPush({ ...base, fetch: answer(404) })).toBe("gone");
    expect(await sendPush({ ...base, fetch: answer(500) })).toBe("failed");
    expect(await sendPush({ ...base, fetch: answer(302) })).toBe("failed");
    // The log gets the host and the answer, never the address with its secret part.
    const why: string[] = [];
    await sendPush({ ...base, fetch: answer(503), onFailure: (w) => why.push(w) });
    expect(why).toEqual([`${new URL(sub.endpoint).host} answered 503`]);
  });

  test("an endpoint outside the push services is never called", async () => {
    let called = false;
    const fetch = (async () => {
      called = true;
      return new Response(null, { status: 201 });
    }) as unknown as typeof globalThis.fetch;
    const r = await sendPush({
      subscription: { ...sub, endpoint: "https://192.168.1.1/x" },
      payload: {},
      vapid: generateVapidKeys(),
      subject: "mailto:a@b.c",
      fetch,
      now: Date.now(),
    });
    expect(r).toBe("gone");
    expect(called).toBe(false);
  });
});

describe("review fixes", () => {
  test("private keys are always 32 bytes, even with leading zeros", () => {
    for (let i = 0; i < 2000; i++) expect(b64(generateVapidKeys().privateKey)).toHaveLength(32);
  });

  test("a subscription key that is not a point counts as gone, not as an exception", async () => {
    const zeros = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url");
    const fetch = (async () =>
      new Response(null, { status: 201 })) as unknown as typeof globalThis.fetch;
    const r = await sendPush({
      subscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/x",
        p256dh: zeros,
        auth: rfc.auth,
      },
      payload: {},
      vapid: generateVapidKeys(),
      subject: "mailto:a@b.c",
      fetch,
      now: Date.now(),
    });
    expect(r).toBe("gone");
  });

  test("a valid point is recognised", () => {
    expect(isValidP256Point(rfc.uaPublic)).toBe(true);
    const zeros = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url");
    expect(isValidP256Point(zeros)).toBe(false);
  });
});
