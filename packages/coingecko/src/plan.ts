/**
 * Plan profiles (design 4.2): which hosts and header a plan uses, our own call budget, what it
 * can do and how large a report it may run. Profiles are frozen; the plan is resolved once at
 * boot (resolve.ts) and never assumed.
 */
import type { PlanId } from "@upb/core/model/report";
import type { CgHost, PlanProfile, Timeframe } from "./types";

export const HOSTS = {
  coins: "https://api.coingecko.com/api/v3",
  pro: "https://pro-api.coingecko.com/api/v3",
  geckoterminal: "https://api.geckoterminal.com/api/v2",
} as const;

/** The report class may use at most this share of each minute; interactive may use it all. */
export const REPORT_SHARE_PERCENT = 75;

/** Shop prices are fresh this long; served stale (while revalidating) up to SHOP_STALE_MS. */
export const SHOP_FRESH_MS: Readonly<Record<PlanId, number>> = {
  keyless: 60_000,
  demo: 30_000,
  analyst: 30_000,
};
export const SHOP_STALE_MS = 5 * 60_000;

/** On-chain simple price takes this many addresses per call (we chunk; docs allow more). */
export const ONCHAIN_PRICE_CHUNK = 30;

const freeze = (profile: PlanProfile): PlanProfile =>
  Object.freeze({
    ...profile,
    baseUrls: Object.freeze({ ...profile.baseUrls }),
    budget: Object.freeze({ ...profile.budget }),
    reportMethods: Object.freeze([...profile.reportMethods]),
    report: Object.freeze({ ...profile.report }),
  });

export const PLAN_PROFILES: Readonly<Record<PlanId, PlanProfile>> = Object.freeze({
  keyless: freeze({
    id: "keyless",
    baseUrls: { coins: HOSTS.coins, onchain: HOSTS.geckoterminal },
    onchainPrefix: "",
    keyHeader: null,
    // Keyless is about 5/min per IP and shared with neighbours; GeckoTerminal answered 429 on
    // the 6th call within ~30 s (docs/spikes F2). Each host has its own bucket.
    budget: { perMinute: 4, perDay: null },
    // docs/spikes F1: two addresses answer 400 with error_code 10012.
    maxAddressesPerPriceCall: 1,
    reportMethods: ["pair_1m", "usd_1m", "prior_trade"],
    secondCandles: false,
    report: { maxSwaps: 10, days: 2 },
    badge: "Keyless · minute candles",
  }),
  demo: freeze({
    id: "demo",
    baseUrls: { coins: HOSTS.coins, onchain: HOSTS.coins },
    onchainPrefix: "/onchain",
    keyHeader: "x-cg-demo-api-key",
    // Demo: 100/min and 10,000/month from CoinGecko; we keep headroom.
    budget: { perMinute: 80, perDay: 300 },
    // Docs (2026-12-11) state 515 per request without a per-plan note; VERIFY with a Demo key.
    // A plan_error on a multi-address call falls back to one address per call.
    maxAddressesPerPriceCall: 30,
    reportMethods: ["pair_1m", "usd_1m", "prior_trade"],
    secondCandles: false,
    report: { maxSwaps: 50, days: 7 },
    badge: "Demo · minute candles",
  }),
  analyst: freeze({
    id: "analyst",
    baseUrls: { coins: HOSTS.pro, onchain: HOSTS.pro },
    onchainPrefix: "/onchain",
    keyHeader: "x-cg-pro-api-key",
    // Analyst: 500/min and 500,000/month from CoinGecko; we keep headroom.
    budget: { perMinute: 400, perDay: 15_000 },
    maxAddressesPerPriceCall: 30,
    reportMethods: ["pair_1s", "usd_1s", "pair_1m", "usd_1m", "prior_trade"],
    secondCandles: true,
    report: { maxSwaps: 200, days: 30 },
    badge: "Analyst · 1-second candles",
  }),
});

/**
 * The same plan without second candles (a 401 on `ohlcv/second`, design 4.2): minute methods
 * only, and a badge that says so.
 */
export function withoutSecondCandles(profile: PlanProfile): PlanProfile {
  if (!profile.secondCandles) return profile;
  const name = profile.badge.split(" · ")[0] ?? profile.id;
  return freeze({
    ...profile,
    secondCandles: false,
    reportMethods: profile.reportMethods.filter((m) => timeframeOf(m) !== "second"),
    badge: `${name} · minute candles`,
  });
}

export function planProfile(id: PlanId): PlanProfile {
  return PLAN_PROFILES[id];
}

/**
 * The URL for a path on one of the plan's hosts. On-chain paths are written without the
 * /onchain prefix ("/networks/solana/..."); keyed plans add it, keyless goes to GeckoTerminal.
 */
export function cgUrl(
  profile: PlanProfile,
  host: CgHost,
  path: string,
  query: Readonly<Record<string, string>> = {},
): URL {
  if (!path.startsWith("/")) throw new RangeError("cgUrl: path must start with /");
  const prefix = host === "onchain" ? profile.onchainPrefix : "";
  const url = new URL(`${profile.baseUrls[host]}${prefix}${path}`);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return url;
}

/**
 * The budget bucket a host belongs to: its origin. Keyed plans use one origin for both hosts,
 * so they share one budget; keyless counts CoinGecko and GeckoTerminal apart.
 */
export function bucketOf(profile: PlanProfile, host: CgHost): string {
  return new URL(profile.baseUrls[host]).origin;
}

export function timeframeOf(method: PlanProfile["reportMethods"][number]): Timeframe | "trade" {
  if (method === "prior_trade") return "trade";
  return method.endsWith("_1s") ? "second" : "minute";
}

/** Analyst reads pool trades by time range around a fill; other plans read the latest 300. */
export function tradesInRange(profile: Pick<PlanProfile, "id">): boolean {
  return profile.id === "analyst";
}

/** Call limit for the report class in one minute (75 %, at least one call). */
export function reportShare(perMinute: number): number {
  return Math.max(1, Math.floor((perMinute * REPORT_SHARE_PERCENT) / 100));
}
