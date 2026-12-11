/**
 * Rate-limit identity (design 2.6, H15). The client is the socket peer. X-Forwarded-For counts
 * only when TRUSTED_PROXY_HOPS > 0 and the peer is trusted (loopback or a configured CIDR);
 * then the Nth entry from the right, which the nearest trusted proxy wrote. IPv4-mapped IPv6 is
 * folded to IPv4 and IPv6 is keyed by its /64, so one host cannot mint endless buckets.
 */

/** Key for a peer we cannot parse: all such requests share one bucket. */
export const UNKNOWN_CLIENT = "unknown";

/** One decimal octet, no leading zeros (so "010" is never read as octal or decimal). */
const OCTET = /^(0|[1-9]\d{0,2})$/;

function parseIpv4(text: string): number[] | null {
  const parts = text.split(".");
  if (parts.length !== 4 || !parts.every((part) => OCTET.test(part))) return null;
  const octets = parts.map((part) => Number.parseInt(part, 10));
  return octets.every((octet) => octet <= 255) ? octets : null;
}

function groupsOf(part: string): number[] | null {
  if (part === "") return [];
  const out: number[] = [];
  const pieces = part.split(":");
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i] ?? "";
    if (i === pieces.length - 1 && piece.includes(".")) {
      const v4 = parseIpv4(piece);
      if (v4 === null) return null;
      out.push(((v4[0] ?? 0) << 8) | (v4[1] ?? 0), ((v4[2] ?? 0) << 8) | (v4[3] ?? 0));
      continue;
    }
    if (!/^[0-9a-fA-F]{1,4}$/.test(piece)) return null;
    out.push(Number.parseInt(piece, 16));
  }
  return out;
}

/** Eight 16-bit groups, or null. Accepts "::" compression, a zone id and an IPv4 tail. */
export function parseIpv6(input: string): number[] | null {
  const text = input.split("%")[0] ?? "";
  if (text.length === 0 || text.length > 45) return null;
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = groupsOf(halves[0] ?? "");
  const tail = halves.length === 2 ? groupsOf(halves[1] ?? "") : [];
  if (head === null || tail === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

export type Ip = { v: 4; octets: number[] } | { v: 6; groups: number[] };

function foldMapped(groups: number[]): Ip {
  const mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (mapped) {
    const hi = groups[6] ?? 0;
    const lo = groups[7] ?? 0;
    return { v: 4, octets: [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff] };
  }
  return { v: 6, groups };
}

/** Parses one address; IPv4-mapped IPv6 (::ffff:a.b.c.d) becomes IPv4. */
export function parseIp(input: string): Ip | null {
  const text = input.trim();
  const v4 = parseIpv4(text);
  if (v4 !== null) return { v: 4, octets: v4 };
  const bracketed = /^\[(.+)\]$/.exec(text);
  const groups = parseIpv6(bracketed?.[1] ?? text);
  if (groups === null) return null;
  return foldMapped(groups);
}

export function isLoopback(ip: Ip): boolean {
  if (ip.v === 4) return ip.octets[0] === 127;
  return ip.groups.slice(0, 7).every((g) => g === 0) && ip.groups[7] === 1;
}

type Cidr = { v: 4; network: bigint; mask: bigint } | { v: 6; network: bigint; mask: bigint };

const PREFIX = /^(0|[1-9]\d{0,2})$/;

function ipv4ToBigInt(octets: readonly number[]): bigint {
  return (
    (BigInt(octets[0] ?? 0) << 24n) |
    (BigInt(octets[1] ?? 0) << 16n) |
    (BigInt(octets[2] ?? 0) << 8n) |
    BigInt(octets[3] ?? 0)
  );
}

function ipv6ToBigInt(groups: readonly number[]): bigint {
  let value = 0n;
  for (const group of groups) value = (value << 16n) | BigInt(group);
  return value;
}

function maskOf(bits: number, prefix: number): bigint {
  if (prefix === 0) return 0n;
  return ((1n << BigInt(prefix)) - 1n) << BigInt(bits - prefix);
}

function parseCidr(input: string): Cidr | null {
  const text = input.trim();
  const slash = text.indexOf("/");
  if (slash <= 0 || text.indexOf("/", slash + 1) >= 0) return null;
  const addrText = text.slice(0, slash);
  const prefixText = text.slice(slash + 1);
  if (addrText.includes("%") || !PREFIX.test(prefixText)) return null;
  const prefix = Number.parseInt(prefixText, 10);

  const v4 = parseIpv4(addrText);
  if (v4 !== null) {
    if (prefix > 32) return null;
    const mask = maskOf(32, prefix);
    return { v: 4, network: ipv4ToBigInt(v4) & mask, mask };
  }

  const groups = parseIpv6(addrText);
  if (groups === null || prefix > 128) return null;
  const folded = foldMapped(groups);
  if (folded.v === 4 && prefix >= 96) {
    const mask = maskOf(32, prefix - 96);
    return { v: 4, network: ipv4ToBigInt(folded.octets) & mask, mask };
  }
  const mask = maskOf(128, prefix);
  return { v: 6, network: ipv6ToBigInt(groups) & mask, mask };
}

type CompiledCidr = { network: bigint; mask: bigint };

/** Pre-compiled trusted-proxy predicate returned by `createTrustedProxyMatcher`. */
export type TrustedProxyMatcher = (peerIp: Ip | string) => boolean;

/**
 * Pre-compiles trusted proxy CIDRs once so per-request checks avoid re-parsing CIDR strings.
 * Loopback (127.0.0.0/8, ::1, ::ffff:127.0.0.0/8) is always trusted; malformed CIDRs fail closed.
 */
export function createTrustedProxyMatcher(cidrs: readonly string[] = []): TrustedProxyMatcher {
  const v4: CompiledCidr[] = [];
  const v6: CompiledCidr[] = [];
  for (const raw of cidrs) {
    const cidr = parseCidr(raw);
    if (cidr === null) continue;
    (cidr.v === 4 ? v4 : v6).push({ network: cidr.network, mask: cidr.mask });
  }
  return (peerIp) => {
    const ip = typeof peerIp === "string" ? parseIp(peerIp) : peerIp;
    if (ip === null) return false;
    if (isLoopback(ip)) return true;
    const list = ip.v === 4 ? v4 : v6;
    if (list.length === 0) return false;
    const value = ip.v === 4 ? ipv4ToBigInt(ip.octets) : ipv6ToBigInt(ip.groups);
    for (const cidr of list) {
      if ((value & cidr.mask) === cidr.network) return true;
    }
    return false;
  };
}

/**
 * True when the peer is loopback (127.0.0.0/8, ::1, ::ffff:127.0.0.0/8) or falls inside one of
 * the configured IPv4/IPv6 CIDRs. Unparseable peers and malformed CIDRs fail closed.
 */
export function isTrustedProxy(peerIp: Ip | string, cidrs: readonly string[] = []): boolean {
  const ip = typeof peerIp === "string" ? parseIp(peerIp) : peerIp;
  if (ip === null) return false;
  if (isLoopback(ip)) return true;
  return createTrustedProxyMatcher(cidrs)(ip);
}

/** "ip4:1.2.3.4" or "ip6:2001:db8:0:1::/64". */
export function ipKey(ip: Ip): string {
  if (ip.v === 4) return `ip4:${ip.octets.join(".")}`;
  const prefix = ip.groups.slice(0, 4).map((g) => g.toString(16));
  return `ip6:${prefix.join(":")}::/64`;
}

/** The Nth entry from the right of X-Forwarded-For, or null when it is missing or bad. */
function forwardedHop(header: string | null, hops: number): Ip | null {
  if (header === null || header.length > 2048) return null;
  const entries = header.split(",").map((entry) => entry.trim());
  const entry = entries[entries.length - hops];
  if (entry === undefined || entry === "") return null;
  return parseIp(entry);
}

/**
 * The rate-limit key for a request. A spoofed X-Forwarded-For changes nothing unless the
 * operator configured trusted hops and the request really came through a trusted proxy
 * (loopback or a configured CIDR); a missing or malformed header then falls back to the peer
 * (one shared bucket), never to a key the client chose.
 */
export function clientKey(
  peer: string,
  headers: Headers,
  trustedProxyHops: number,
  trustedProxy: readonly string[] | TrustedProxyMatcher = [],
): string {
  const peerIp = parseIp(peer);
  if (peerIp === null) return UNKNOWN_CLIENT;
  if (trustedProxyHops > 0) {
    const trusted =
      typeof trustedProxy === "function"
        ? trustedProxy(peerIp)
        : isTrustedProxy(peerIp, trustedProxy);
    if (trusted) {
      const forwarded = forwardedHop(headers.get("x-forwarded-for"), trustedProxyHops);
      if (forwarded !== null) return ipKey(forwarded);
    }
  }
  return ipKey(peerIp);
}
