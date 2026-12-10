/**
 * The web's Content-Security-Policy, built per request around a fresh nonce (design 6.5).
 * Production has zero exceptions; development adds only what Next's dev server needs
 * (ADR 0002). Scripts are nonce-only in both modes.
 */

export const IMAGE_HOSTS = [
  "https://coin-images.coingecko.com",
  "https://assets.geckoterminal.com",
] as const;

/** Inbound headers a browser could use to choose its own rate-limit bucket (design 2.6). */
export const FORWARDING_HEADERS = ["x-forwarded-for", "forwarded", "x-real-ip"] as const;

export function buildCsp(nonce: string, dev: boolean): string {
  if (!/^[A-Za-z0-9+/_-]{16,}={0,2}$/.test(nonce)) throw new RangeError("csp: bad nonce");
  const directives: [string, ...string[]][] = [
    ["default-src", "'self'"],
    ["script-src", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])],
    // Next's dev server injects style tags without a nonce; a nonce would disable
    // 'unsafe-inline', so dev drops the nonce for styles only.
    ["style-src", "'self'", ...(dev ? ["'unsafe-inline'"] : [`'nonce-${nonce}'`])],
    ["img-src", "'self'", "data:", ...IMAGE_HOSTS],
    ["font-src", "'self'"],
    ["connect-src", "'self'", ...(dev ? ["ws://localhost:*", "ws://127.0.0.1:*"] : [])],
    ["object-src", "'none'"],
    ["base-uri", "'none'"],
    ["frame-ancestors", "'none'"],
    ["form-action", "'self'"],
    ...(dev ? [] : [["upgrade-insecure-requests"] as [string]]),
  ];
  return directives.map((parts) => parts.join(" ")).join("; ");
}

/** 128 random bits as base64: a fresh nonce per request. */
export function newNonce(random: (bytes: Uint8Array) => Uint8Array): string {
  const bytes = random(new Uint8Array(16));
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

/** A copy of the request headers without any client-supplied forwarding header. */
export function stripForwarding(headers: Headers): Headers {
  const copy = new Headers(headers);
  for (const name of FORWARDING_HEADERS) copy.delete(name);
  return copy;
}
