import { isIP } from "node:net";

/** Strips the IPv4-mapped IPv6 prefix (`::ffff:10.0.0.1` → `10.0.0.1`). */
export function normalizeIp(ip: string): string {
  return ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
}

/** Matches an address against a list of IPs and IPv4 CIDR ranges (ADR 0012, engineering §1). */
export function isTrusted(ip: string, trusted: readonly string[]): boolean {
  const addr = normalizeIp(ip);
  return trusted.some((entry) => {
    const [range, bits] = entry.split("/");
    if (!range) return false;
    if (bits === undefined) return normalizeIp(range) === addr;
    if (isIP(range) !== 4 || isIP(addr) !== 4) return false;
    const n = Number(bits);
    if (!Number.isInteger(n) || n < 0 || n > 32) return false;
    const mask = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
    return (ipv4ToInt(range) & mask) === (ipv4ToInt(addr) & mask);
  });
}

/**
 * The client's address. Forwarded headers count only when the direct peer is a trusted proxy;
 * then the rightmost address that is not itself a trusted proxy wins. There is no default trusted
 * range (ADR 0009, ADR 0012).
 */
export function clientIp(
  remote: string | undefined,
  forwardedFor: string | null | undefined,
  trusted: readonly string[],
): string | undefined {
  if (!remote) return undefined;
  let ip = normalizeIp(remote);
  if (!forwardedFor || !isTrusted(ip, trusted)) return ip;
  const chain = forwardedFor
    .split(",")
    .map((s) => s.trim())
    .filter((s) => isIP(normalizeIp(s)));
  for (let i = chain.length - 1; i >= 0; i--) {
    ip = normalizeIp(chain[i] as string);
    if (!isTrusted(ip, trusted)) return ip;
  }
  return ip;
}

/** An entry of the trusted-proxy list: an IP address or an IPv4 CIDR range. */
export function isValidProxyEntry(entry: string): boolean {
  const [range, bits, extra] = entry.split("/");
  if (!range || extra !== undefined) return false;
  if (bits === undefined) return isIP(range) !== 0;
  const n = Number(bits);
  return isIP(range) === 4 && /^\d+$/.test(bits) && n >= 0 && n <= 32;
}
