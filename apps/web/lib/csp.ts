/**
 * The web's Content-Security-Policy, built per request around a fresh nonce (design 6.5).
 * Production without Privy has zero exceptions; development adds only what Next's dev server
 * needs (ADR 0002). Scripts are nonce-only in every mode. When Privy sign-in is configured
 * (`opts.privy === true`), only Privy's documented Solana origins and modal inline styles are
 * admitted; scripts remain strictly nonce-only.
 */

export const IMAGE_HOSTS = [
  "https://coin-images.coingecko.com",
  "https://assets.coingecko.com",
  "https://assets.geckoterminal.com",
  "https://assets.tokens.xyz",
] as const;

/** Official third-party chart widget origins embedded via sandboxed iframes on `/t/[symbol]`. */
export const CHART_FRAME_HOSTS = [
  "https://s.tradingview.com",
  "https://www.tradingview.com",
  "https://www.geckoterminal.com",
] as const;

/** Privy's documented Solana-only CSP origins (docs.privy.io). */
export const PRIVY_IMAGE_HOSTS = ["https://explorer-api.walletconnect.com"] as const;

export const PRIVY_FRAME_HOSTS = [
  "https://auth.privy.io",
  "https://verify.walletconnect.com",
  "https://verify.walletconnect.org",
  "https://challenges.cloudflare.com",
] as const;

export const PRIVY_CONNECT_HOSTS = [
  "https://auth.privy.io",
  "https://*.rpc.privy.systems",
  "wss://relay.walletconnect.com",
  "wss://relay.walletconnect.org",
  "https://explorer-api.walletconnect.com",
  "https://api.mainnet-beta.solana.com",
  "wss://api.mainnet-beta.solana.com",
] as const;

/** Stripe / Link origins admitted only when Privy fiat funding is enabled (docs.stripe.com). */
export const STRIPE_IMAGE_HOSTS = ["https://*.stripe.com", "https://*.link.com"] as const;

export const STRIPE_FRAME_HOSTS = [
  "https://js.stripe.com",
  "https://*.js.stripe.com",
  "https://hooks.stripe.com",
  "https://crypto.link.com",
  "https://link.com",
  "https://*.link.com",
] as const;

export const STRIPE_CONNECT_HOSTS = [
  "https://api.stripe.com",
  "https://crypto.link.com",
  "https://link.com",
  "https://*.link.com",
  "https://google.com/pay",
] as const;

/** Inbound headers a browser could use to choose its own rate-limit bucket (design 2.6). */
export const FORWARDING_HEADERS = ["x-forwarded-for", "forwarded", "x-real-ip"] as const;

export interface CspOptions {
  readonly privy?: boolean;
  readonly funding?: boolean;
}

export function buildCsp(nonce: string, dev: boolean, opts: CspOptions = {}): string {
  if (!/^[A-Za-z0-9+/_-]{16,}={0,2}$/.test(nonce)) throw new RangeError("csp: bad nonce");
  const privy = opts.privy === true;
  const funding = privy && opts.funding === true;
  const frameHosts = [
    ...CHART_FRAME_HOSTS,
    ...(privy ? PRIVY_FRAME_HOSTS : []),
    ...(funding ? STRIPE_FRAME_HOSTS : []),
  ];
  const directives: [string, ...string[]][] = [
    ["default-src", "'self'"],
    ["script-src", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])],
    // Next's dev server and Privy's sign-in modal inject inline styles without a nonce; a nonce
    // next to 'unsafe-inline' would disable it, so style-src drops the nonce only in those modes.
    ["style-src", "'self'", ...(dev || privy ? ["'unsafe-inline'"] : [`'nonce-${nonce}'`])],
    [
      "img-src",
      "'self'",
      ...(privy ? ["blob:"] : []),
      "data:",
      ...IMAGE_HOSTS,
      ...(privy ? PRIVY_IMAGE_HOSTS : []),
      ...(funding ? STRIPE_IMAGE_HOSTS : []),
    ],
    ["font-src", "'self'"],
    [
      "connect-src",
      "'self'",
      ...(dev ? ["ws://localhost:*", "ws://127.0.0.1:*"] : []),
      ...(privy ? PRIVY_CONNECT_HOSTS : []),
      ...(funding ? STRIPE_CONNECT_HOSTS : []),
    ],
    ["frame-src", ...frameHosts],
    ["child-src", ...frameHosts],
    ...(privy ? ([["worker-src", "'self'"]] as [string, ...string[]][]) : []),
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
