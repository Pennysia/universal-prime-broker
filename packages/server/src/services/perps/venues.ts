/**
 * Multi-venue Perps registry (Solana-native Pacifica, Phoenix Perps, Jupiter Perps, GMTrade +
 * omnichain Hyperliquid, Orderly, Lighter, Aster) using injected `fetch`, on-chain RPC decoding
 * for Jupiter Perps, fail-closed error handling (zero synthesized prices), and SWR caching.
 */
import type { Clock, FetchFn, Secret, Timers } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import type { SwrCache, SwrCacheFactory } from "../../module";
import { loadGmtradeMarkets } from "./adapters/gmtrade";
import {
  ASTER_BASE_URL,
  HYPERLIQUID_INFO_URL,
  LIGHTER_BASE_URL,
  ORDERLY_BASE_URL,
  parseAsterMarkets,
  parseHyperliquidMarkets,
  parseLighterMarkets,
  parseOrderlyMarkets,
} from "./adapters/omnichain-parse";
import { loadJupiterPerpsOnChain } from "./jupiter-onchain";
import { parseJupiterPerpsMarkets, parsePacificaMarkets, parsePhoenixMarkets } from "./parse";
import {
  ALL_PERPS_VENUES,
  type PerpsMarket,
  type PerpsVenueErrorReason,
  type PerpsVenueId,
  type PerpsVenueResult,
} from "./types";

export const PACIFICA_BASE_URL = "https://api.pacifica.fi/api/v1";
export const PHOENIX_BASE_URL = "https://perp-api.phoenix.trade";
export const PUBLIC_MAINNET_RPC_URL = "https://api.mainnet-beta.solana.com";

const DEFAULT_FRESH_MS = 5_000;
const DEFAULT_STALE_MS = 25_000;
const DEFAULT_VENUE_TIMEOUT_MS = 4_500;
const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1_000;

export interface PerpsVenueOptions {
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly timers?: Timers;
  readonly cache?: SwrCacheFactory;
  readonly rpc?: Pick<Rpc, "getMultipleAccounts">;
  readonly fallbackRpcUrl?: string;
  readonly pacificaBaseUrl?: string;
  readonly pacificaApiKey?: Secret | null;
  readonly phoenixBaseUrl?: string;
  /** Optional legacy JSON endpoint override for tests; production uses on-chain RPC. */
  readonly jupiterPerpsUrl?: string;
  readonly gmtradeBaseUrl?: string;
  readonly hyperliquidInfoUrl?: string;
  readonly orderlyBaseUrl?: string;
  readonly lighterBaseUrl?: string;
  readonly asterBaseUrl?: string;
  readonly freshMs?: number;
  readonly staleMs?: number;
  readonly venueTimeoutMs?: number;
}

class VenueFetchError extends Error {
  readonly reason: PerpsVenueErrorReason;
  constructor(reason: PerpsVenueErrorReason) {
    super(reason);
    this.reason = reason;
  }
}

async function reqJson(fetchFn: FetchFn, url: string, init: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch {
    throw new VenueFetchError("unreachable");
  }
  if (res.status === 429) throw new VenueFetchError("rate_limited");
  if (!res.ok) throw new VenueFetchError("unreachable");
  try {
    return await res.json();
  } catch {
    throw new VenueFetchError("bad_response");
  }
}

const fetchJson = (
  fetchFn: FetchFn,
  url: string,
  signal: AbortSignal,
  headers: Record<string, string> = {},
) => reqJson(fetchFn, url, { headers: { accept: "application/json", ...headers }, signal });

const postJson = (
  fetchFn: FetchFn,
  url: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
) =>
  reqJson(fetchFn, url, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

function createMemorySwr<V>(clock: Clock, freshMs: number, staleMs: number): SwrCache<V> {
  const maxAge = Math.min(MAX_CACHE_AGE_MS, freshMs + staleMs);
  const store = new Map<string, { value: V; storedAt: number }>();
  return {
    async get(key, load) {
      const hit = store.get(key);
      if (hit !== undefined && clock.now() - hit.storedAt < maxAge) return hit.value;
      const value = await load(new AbortController().signal);
      store.set(key, { value, storedAt: clock.now() });
      return value;
    },
    peek(key) {
      const hit = store.get(key);
      return hit === undefined || clock.now() - hit.storedAt >= maxAge ? undefined : hit.value;
    },
    delete(key) {
      store.delete(key);
    },
  };
}

export interface PerpsVenueRegistry {
  fetchVenue(venue: PerpsVenueId, signal: AbortSignal): Promise<PerpsVenueResult>;
  listAll(
    signal: AbortSignal,
    venues?: readonly PerpsVenueId[],
  ): Promise<readonly PerpsVenueResult[]>;
}

export function createPerpsVenueRegistry(options: PerpsVenueOptions): PerpsVenueRegistry {
  const freshMs = Math.max(1_000, Math.min(options.freshMs ?? DEFAULT_FRESH_MS, MAX_CACHE_AGE_MS));
  const staleMs = Math.max(
    0,
    Math.min(options.staleMs ?? DEFAULT_STALE_MS, MAX_CACHE_AGE_MS - freshMs),
  );
  const cache = options.cache
    ? options.cache.create<readonly PerpsMarket[]>("perps-venues", {
        freshMs,
        staleMs,
        maxEntries: 16,
      })
    : createMemorySwr<readonly PerpsMarket[]>(options.clock, freshMs, staleMs);

  async function loadVenue(
    venue: PerpsVenueId,
    signal: AbortSignal,
  ): Promise<readonly PerpsMarket[]> {
    const now = options.clock.now();
    if (venue === "pacifica") {
      const base = options.pacificaBaseUrl ?? PACIFICA_BASE_URL;
      const hdrs: Record<string, string> =
        options.pacificaApiKey != null ? { "PF-API-KEY": options.pacificaApiKey.reveal() } : {};
      const [info, prices, fees] = await Promise.all([
        fetchJson(options.fetchFn, `${base}/info`, signal, hdrs),
        fetchJson(options.fetchFn, `${base}/info/prices`, signal, hdrs),
        fetchJson(options.fetchFn, `${base}/info/fees`, signal, hdrs).catch(() => null),
      ]);
      const parsed = parsePacificaMarkets(info, prices, fees, now);
      if (parsed === null) throw new VenueFetchError("bad_response");
      return parsed;
    }
    if (venue === "phoenix") {
      const base = options.phoenixBaseUrl ?? PHOENIX_BASE_URL;
      const [marketsBody, statsBody] = await Promise.all([
        fetchJson(options.fetchFn, `${base}/v1/view/exchange/markets`, signal),
        fetchJson(options.fetchFn, `${base}/v1/markets/stats/latest`, signal).catch(() => null),
      ]);
      const parsed = parsePhoenixMarkets(marketsBody, now, statsBody);
      if (parsed === null || parsed.length === 0) throw new VenueFetchError("bad_response");
      return parsed;
    }
    if (venue === "gmtrade") {
      const res = await loadGmtradeMarkets({
        fetchFn: options.fetchFn,
        now,
        signal,
        ...(options.gmtradeBaseUrl !== undefined ? { baseUrl: options.gmtradeBaseUrl } : {}),
      });
      if (!res.ok) throw new VenueFetchError(res.reason);
      return res.markets;
    }
    if (venue === "hyperliquid") {
      const url = options.hyperliquidInfoUrl ?? HYPERLIQUID_INFO_URL;
      const body = await postJson(options.fetchFn, url, { type: "metaAndAssetCtxs" }, signal);
      const parsed = parseHyperliquidMarkets(body, now);
      if (parsed === null || parsed.length === 0) throw new VenueFetchError("bad_response");
      return parsed;
    }
    if (venue === "orderly") {
      const base = options.orderlyBaseUrl ?? ORDERLY_BASE_URL;
      const [futuresBody, infoBody] = await Promise.all([
        fetchJson(options.fetchFn, `${base}/v1/public/futures`, signal),
        fetchJson(options.fetchFn, `${base}/v1/public/info`, signal).catch(() => null),
      ]);
      const parsed = parseOrderlyMarkets(futuresBody, infoBody, now);
      if (parsed === null || parsed.length === 0) throw new VenueFetchError("bad_response");
      return parsed;
    }
    if (venue === "lighter") {
      const base = options.lighterBaseUrl ?? LIGHTER_BASE_URL;
      const [detailsBody, fundingBody] = await Promise.all([
        fetchJson(options.fetchFn, `${base}/api/v1/orderBookDetails`, signal),
        fetchJson(options.fetchFn, `${base}/api/v1/funding-rates`, signal).catch(() => null),
      ]);
      const parsed = parseLighterMarkets(detailsBody, fundingBody, now);
      if (parsed === null || parsed.length === 0) throw new VenueFetchError("bad_response");
      return parsed;
    }
    if (venue === "aster") {
      const base = options.asterBaseUrl ?? ASTER_BASE_URL;
      const [premiumBody, exchangeInfoBody] = await Promise.all([
        fetchJson(options.fetchFn, `${base}/fapi/v1/premiumIndex`, signal),
        fetchJson(options.fetchFn, `${base}/fapi/v1/exchangeInfo`, signal).catch(() => null),
      ]);
      const parsed = parseAsterMarkets(premiumBody, exchangeInfoBody, now);
      if (parsed === null || parsed.length === 0) throw new VenueFetchError("bad_response");
      return parsed;
    }
    if (options.jupiterPerpsUrl !== undefined) {
      const body = await fetchJson(options.fetchFn, options.jupiterPerpsUrl, signal);
      const parsed = parseJupiterPerpsMarkets(body, now);
      if (parsed === null) throw new VenueFetchError("bad_response");
      return parsed;
    }
    const onchain = await loadJupiterPerpsOnChain({
      ...(options.rpc === undefined ? {} : { rpc: options.rpc }),
      fetchFn: options.fetchFn,
      fallbackRpcUrl: options.fallbackRpcUrl ?? PUBLIC_MAINNET_RPC_URL,
      now,
      signal,
    });
    if (onchain === null) throw new VenueFetchError("unreachable");
    return onchain;
  }

  const venueTimeoutMs = Math.max(10, options.venueTimeoutMs ?? DEFAULT_VENUE_TIMEOUT_MS);

  async function loadVenueBounded(venue: PerpsVenueId, swrSignal: AbortSignal) {
    const controller = new AbortController();
    const flightSignal = AbortSignal.any([swrSignal, controller.signal]);
    let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
    let injectedTimer: ReturnType<Timers["setTimeout"]> | null = null;
    try {
      return await new Promise<readonly PerpsMarket[]>((resolve, reject) => {
        const onTimeout = () => {
          controller.abort();
          reject(new VenueFetchError("unreachable"));
        };
        if (options.timers !== undefined) {
          injectedTimer = options.timers.setTimeout(onTimeout, venueTimeoutMs);
        } else {
          timer = globalThis.setTimeout(onTimeout, venueTimeoutMs);
        }
        loadVenue(venue, flightSignal).then(resolve, reject);
      });
    } finally {
      if (injectedTimer !== null) options.timers?.clearTimeout(injectedTimer);
      if (timer !== null) globalThis.clearTimeout(timer);
    }
  }

  async function fetchVenue(venue: PerpsVenueId, signal: AbortSignal): Promise<PerpsVenueResult> {
    if (signal.aborted) return { ok: false, venue, reason: "unreachable" };
    // Never tie the shared SWR single-flight to a single caller's abort signal; race caller abort locally.
    const shared = cache.get(venue, (s) => loadVenueBounded(venue, s));
    let onAbort: (() => void) | null = null;
    try {
      const markets = await new Promise<readonly PerpsMarket[]>((resolve, reject) => {
        onAbort = () => reject(new VenueFetchError("unreachable"));
        signal.addEventListener("abort", onAbort, { once: true });
        shared.then(resolve, reject);
      });
      return { ok: true, venue, markets };
    } catch (err) {
      void shared.catch(() => {});
      const reason = err instanceof VenueFetchError ? err.reason : "unreachable";
      return { ok: false, venue, reason };
    } finally {
      if (onAbort !== null) signal.removeEventListener("abort", onAbort);
    }
  }

  return {
    fetchVenue,
    listAll: (signal, venues = ALL_PERPS_VENUES) =>
      Promise.all(venues.map((v) => fetchVenue(v, signal))),
  };
}
