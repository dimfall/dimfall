import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { allowedAddress, checkUrl, OutgoingBlocked, outgoing } from "../src/http/outgoing.ts";

const publicPolicy = { publicInstance: true };
const selfhosted = { publicInstance: false };

describe("which addresses outgoing requests may reach (engineering 7.2)", () => {
  test("public instance: public only; private, loopback, link-local and mapped forms are closed", () => {
    expect(allowedAddress("93.184.216.34", publicPolicy)).toBe(true);
    expect(allowedAddress("2606:4700::1111", publicPolicy)).toBe(true);
    for (const a of [
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.10",
      "127.0.0.1",
      "169.254.169.254",
      "::1",
      "fe80::1",
      "fd00::1",
      "::ffff:10.0.0.1",
      "::ffff:127.0.0.1",
      "100.64.0.1",
      "0.0.0.0",
      "::7f00:1",
      "64:ff9b::a00:1",
      "2002:a00:1::",
    ]) {
      expect(allowedAddress(a, publicPolicy), a).toBe(false);
    }
  });

  test("self-hosted: the LAN is open, loopback only when allowed, link-local never", () => {
    expect(allowedAddress("192.168.1.10", selfhosted)).toBe(true);
    expect(allowedAddress("10.0.0.5", selfhosted)).toBe(true);
    expect(allowedAddress("127.0.0.1", selfhosted)).toBe(false);
    expect(allowedAddress("127.0.0.1", { publicInstance: false, allowLoopback: true })).toBe(true);
    expect(allowedAddress("169.254.169.254", { publicInstance: false, allowLoopback: true })).toBe(
      false,
    );
    expect(allowedAddress("127.0.0.1", { publicInstance: true, allowLoopback: true })).toBe(false);
  });

  test("allowPrivate false closes the LAN and this machine as well", () => {
    const closed = { publicInstance: false, allowLoopback: true, allowPrivate: false };
    for (const a of ["192.168.1.10", "10.0.0.5", "127.0.0.1", "fd00::1", "::ffff:10.0.0.1"]) {
      expect(allowedAddress(a, closed), a).toBe(false);
    }
    expect(allowedAddress("93.184.216.34", closed)).toBe(true);
  });

  test("only http and https URLs without credentials", () => {
    expect(checkUrl("https://ntfy.sh/topic").host).toBe("ntfy.sh");
    for (const bad of ["ftp://x.test/", "file:///etc/passwd", "https://u:p@x.test/", "nope"]) {
      expect(() => checkUrl(bad), bad).toThrow(OutgoingBlocked);
    }
  });
});

describe("a request under the policy", () => {
  let port = 0;
  const seen: string[] = [];
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      seen.push(`${req.method} ${req.url} ${body}`);
      if (req.url === "/broken") {
        res.writeHead(302, { location: "http://[::1" });
        return res.end();
      }
      if (req.url === "/drip") {
        res.writeHead(200);
        const t = setInterval(() => res.write("x"), 50);
        res.on("close", () => clearInterval(t));
        return;
      }
      if (req.url === "/hop") {
        res.writeHead(302, { location: "http://example.test/elsewhere" });
        return res.end();
      }
      res.writeHead(200, { etag: '"v1"', "x-other": "no" });
      res.end("ok");
    });
  });
  beforeAll(async () => {
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    port = (srv.address() as AddressInfo).port;
  });
  afterAll(() => srv.close());

  test("reaches this machine only when loopback is allowed, and sends the body", async () => {
    const r = await outgoing(
      `http://127.0.0.1:${port}/hook`,
      { body: "hello" },
      { publicInstance: false, allowLoopback: true },
    );
    expect(r).toEqual({ status: 200, text: "ok" });
    expect(seen.at(-1)).toBe("POST /hook hello");
    // Only the response headers asked for come back.
    const withHeaders = await outgoing(
      `http://127.0.0.1:${port}/hook`,
      { method: "GET", responseHeaders: ["etag", "x-missing"] },
      { publicInstance: false, allowLoopback: true },
    );
    expect(withHeaders.headers).toEqual({ etag: '"v1"' });
    await expect(outgoing(`http://127.0.0.1:${port}/hook`, {}, publicPolicy)).rejects.toThrow(
      OutgoingBlocked,
    );
    // A name that resolves to loopback is caught when it connects.
    await expect(outgoing(`http://localhost:${port}/hook`, {}, publicPolicy)).rejects.toThrow(
      OutgoingBlocked,
    );
  });

  test("a body is sent with its length, not chunked", async () => {
    let headers: Record<string, string | string[] | undefined> = {};
    const s = createServer((req, res) => {
      headers = req.headers;
      req.resume();
      req.on("end", () => res.end("ok"));
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
    const p = (s.address() as AddressInfo).port;
    await outgoing(
      `http://127.0.0.1:${p}/x`,
      { body: "héllo" },
      { publicInstance: false, allowLoopback: true },
    );
    s.close();
    expect(headers["content-length"]).toBe(String(Buffer.byteLength("héllo")));
    expect(headers["transfer-encoding"]).toBeUndefined();
  });

  test("a redirect to another host is not followed", async () => {
    await expect(
      outgoing(`http://127.0.0.1:${port}/hop`, {}, { publicInstance: false, allowLoopback: true }),
    ).rejects.toThrow(OutgoingBlocked);
  });

  test("a broken redirect is refused, not a crash; a slow drip ends at the deadline", async () => {
    const local = { publicInstance: false, allowLoopback: true };
    await expect(outgoing(`http://127.0.0.1:${port}/broken`, {}, local)).rejects.toThrow(
      OutgoingBlocked,
    );
    const started = Date.now();
    await expect(
      outgoing(`http://127.0.0.1:${port}/drip`, { method: "GET", timeoutMs: 400 }, local),
    ).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
