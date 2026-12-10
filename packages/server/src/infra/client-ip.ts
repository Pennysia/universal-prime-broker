/**
 * Rate-limit identity (design 2.6, H15). The client is the socket peer. X-Forwarded-For counts
 * only when TRUSTED_PROXY_HOPS > 0 and the peer is loopback (our own proxy on this machine);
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

type Ip = { v: 4; octets: number[] } | { v: 6; groups: number[] };

/** Parses one address; IPv4-mapped IPv6 (::ffff:a.b.c.d) becomes IPv4. */
export function parseIp(input: string): Ip | null {
  const text = input.trim();
  const v4 = parseIpv4(text);
  if (v4 !== null) return { v: 4, octets: v4 };
  const bracketed = /^\[(.+)\]$/.exec(text);
  const groups = parseIpv6(bracketed?.[1] ?? text);
  if (groups === null) return null;
  const mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (mapped) {
    const hi = groups[6] ?? 0;
    const lo = groups[7] ?? 0;
    return { v: 4, octets: [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff] };
  }
  return { v: 6, groups };
}

export function isLoopback(ip: Ip): boolean {
  if (ip.v === 4) return ip.octets[0] === 127;
  return ip.groups.slice(0, 7).every((g) => g === 0) && ip.groups[7] === 1;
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
 * operator configured trusted hops and the request really came through a local proxy; a
 * missing or malformed header then falls back to the peer (one shared bucket), never to a
 * key the client chose.
 */
export function clientKey(peer: string, headers: Headers, trustedProxyHops: number): string {
  const peerIp = parseIp(peer);
  if (peerIp === null) return UNKNOWN_CLIENT;
  if (trustedProxyHops > 0 && isLoopback(peerIp)) {
    const forwarded = forwardedHop(headers.get("x-forwarded-for"), trustedProxyHops);
    if (forwarded !== null) return ipKey(forwarded);
  }
  return ipKey(peerIp);
}
