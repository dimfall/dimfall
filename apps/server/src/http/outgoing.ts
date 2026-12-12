import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";

/**
 * Requests to addresses people type in (webhooks, ntfy, later integrations): engineering §7.2.
 * Only http and https, a timeout on every request, redirects only to the same host, and the
 * address is checked when the connection is made, after DNS, so a name cannot point somewhere
 * else between the check and the request. Which ranges are closed is a mode edge:
 *
 * - public instance: private, loopback, link-local and other special ranges, always;
 * - self-hosted: loopback and link-local (cloud metadata), unless the admin allows loopback;
 *   the LAN stays open, since that is where people's own services live.
 */
export interface OutgoingPolicy {
  publicInstance: boolean;
  /** Self-hosted only: let requests reach this machine (a local ntfy, say). */
  allowLoopback?: boolean;
  /**
   * Self-hosted only: false closes the LAN and this machine too (what a member typed in, unless
   * the admin allows local addresses for members). Absent means open, as before.
   */
  allowPrivate?: boolean;
}

/** A request refused by the outgoing-URL policy. */
export class OutgoingBlocked extends Error {}

const always = new BlockList();
// Link-local, including cloud metadata (169.254.169.254), and "this network".
always.addSubnet("169.254.0.0", 16, "ipv4");
always.addSubnet("0.0.0.0", 8, "ipv4");
always.addSubnet("fe80::", 10, "ipv6");

const loopback = new BlockList();
loopback.addSubnet("127.0.0.0", 8, "ipv4");
loopback.addAddress("::1", "ipv6");
loopback.addAddress("::", "ipv6");

const privateRanges = new BlockList();
for (const [net, bits] of [
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["100.64.0.0", 10],
  ["198.18.0.0", 15],
  ["192.0.0.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  privateRanges.addSubnet(net, bits, "ipv4");
}
privateRanges.addSubnet("fc00::", 7, "ipv6");
privateRanges.addSubnet("ff00::", 8, "ipv6");
// IPv4-compatible (::a.b.c.d), NAT64, 6to4 and discard: ways to reach IPv4 ranges through IPv6.
privateRanges.addSubnet("::", 96, "ipv6");
privateRanges.addSubnet("64:ff9b::", 96, "ipv6");
privateRanges.addSubnet("2002::", 16, "ipv6");
privateRanges.addSubnet("100::", 64, "ipv6");

/** The IPv4 inside an IPv4-mapped IPv6 address (::ffff:10.0.0.1), or the address itself. */
function unwrap(address: string): { address: string; family: "ipv4" | "ipv6" } {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped?.[1]) return { address: mapped[1], family: "ipv4" };
  return { address, family: isIP(address) === 6 ? "ipv6" : "ipv4" };
}

/** Whether the policy lets a connection go to this address. */
export function allowedAddress(raw: string, policy: OutgoingPolicy): boolean {
  const { address, family } = unwrap(raw);
  if (always.check(address, family)) return false;
  if (loopback.check(address, family)) {
    return !policy.publicInstance && policy.allowLoopback === true && policy.allowPrivate !== false;
  }
  if (privateRanges.check(address, family))
    return !policy.publicInstance && policy.allowPrivate !== false;
  return true;
}

/** Checks a typed URL before it is stored: right scheme, no credentials, a host. */
export function checkUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OutgoingBlocked("Not a URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new OutgoingBlocked("Only http and https");
  }
  if (url.username || url.password) throw new OutgoingBlocked("No credentials in the URL");
  if (!url.hostname) throw new OutgoingBlocked("No host");
  return url;
}

/** The status and body of an outgoing request. */
export interface OutgoingResponse {
  status: number;
  text: string;
  /** The answer was longer than the cap and was cut off: `text` is not all of it. */
  truncated?: boolean;
  /** The response headers asked for with `responseHeaders`, by lower-case name. */
  headers?: Record<string, string>;
}

const MAX_BODY = 64 * 1024;
const MAX_REDIRECTS = 3;

/**
 * One request under the policy. Every address the name resolves to is checked as the socket
 * connects; a closed one ends the request with `OutgoingBlocked`.
 */
export function outgoing(
  rawUrl: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    /** A larger cap for a known list (a server's whole library); 64 KB otherwise. */
    maxBytes?: number;
    /** Response headers to hand back (lower case), such as `etag` for a conditional request. */
    responseHeaders?: string[];
  },
  policy: OutgoingPolicy,
  redirects = 0,
): Promise<OutgoingResponse> {
  const url = checkUrl(rawUrl);
  const client = url.protocol === "https:" ? https : http;
  const literal = isIP(url.hostname.replace(/^\[|\]$/g, ""));
  if (literal && !allowedAddress(url.hostname.replace(/^\[|\]$/g, ""), policy)) {
    return Promise.reject(new OutgoingBlocked("That address cannot be reached from here"));
  }
  let blocked = false;
  const lookup = (
    hostname: string,
    options: { all?: boolean },
    cb: (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void,
  ) => {
    dnsLookup(hostname, { all: true }, (err, addresses) => {
      if (err) return cb(err, "");
      const list = addresses as LookupAddress[];
      if (list.length === 0 || !list.every((a) => allowedAddress(a.address, policy))) {
        blocked = true;
        return cb(new OutgoingBlocked("That address cannot be reached from here"), "");
      }
      if (options.all) return cb(null, list);
      const first = list[0] as LookupAddress;
      return cb(null, first.address, first.family);
    });
  };

  const ms = init.timeoutMs ?? 10_000;
  const cap = init.maxBytes ?? MAX_BODY;
  return new Promise((resolve, reject) => {
    // A body goes with its length: some servers (Emby) do not read a chunked request body.
    const hasLength = Object.keys(init.headers ?? {}).some(
      (k) => k.toLowerCase() === "content-length",
    );
    const lengthHeader: Record<string, string> =
      init.body !== undefined && !hasLength
        ? { "content-length": String(Buffer.byteLength(init.body)) }
        : {};
    const req = client.request(
      url,
      {
        method: init.method ?? "POST",
        headers: { "user-agent": "Dimfall", ...lengthHeader, ...init.headers },
        lookup: lookup as never,
        timeout: ms,
        // The whole request has a deadline, not only quiet sockets: a server that drips bytes
        // cannot hold it open.
        signal: AbortSignal.timeout(ms),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if (status >= 300 && status < 400 && location) {
          res.resume();
          let next: URL;
          try {
            next = new URL(location, url);
          } catch {
            return reject(new OutgoingBlocked("A redirect to an address that is not valid"));
          }
          if (next.origin !== url.origin || redirects >= MAX_REDIRECTS) {
            return reject(new OutgoingBlocked("Redirects only to the same host"));
          }
          return resolve(outgoing(next.toString(), init, policy, redirects + 1));
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size <= cap) chunks.push(c);
          // Enough read: what follows is not needed and must not keep the request open.
          else res.destroy();
        });
        const picked: Record<string, string> = {};
        for (const name of init.responseHeaders ?? []) {
          const value = res.headers[name];
          if (value !== undefined) picked[name] = Array.isArray(value) ? value.join(", ") : value;
        }
        const done = () =>
          resolve({
            status,
            text: Buffer.concat(chunks).toString("utf8"),
            ...(size > cap ? { truncated: true } : {}),
            ...(init.responseHeaders ? { headers: picked } : {}),
          });
        res.on("end", done);
        res.on("close", done);
        res.on("error", (e) => (size > cap ? done() : reject(e)));
      },
    );
    req.on("timeout", () => req.destroy(new Error("The request timed out")));
    req.on("error", (e) => reject(blocked ? new OutgoingBlocked(e.message) : e));
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}
