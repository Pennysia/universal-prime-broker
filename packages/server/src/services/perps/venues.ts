/** Multi-venue Perps registry (13 venues) with injected fetch, fail-closed errors, and SWR caching. */
import type { Clock, FetchFn, Secret, Timers } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import type { SwrCache, SwrCacheFactory } from "../../module";
import { loadBackpackMarkets } from "./adapters/backpack";
import { loadBulkMarkets } from "./adapters/bulk";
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
import {
  loadBulletMarkets,
  loadImperialMarkets,
  loadVelocityMarkets,
} from "./adapters/solana-clobs";
import { loadJupiterPerpsOnChain } from "./jupiter-onchain";
import { fetchPacifica } from "./pacifica-http";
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
  readonly bulkBaseUrl?: string;
  readonly bulletBaseUrl?: string;
  readonly imperialBaseUrl?: string;
  readonly velocityDataUrl?: string;
  readonly backpackBaseUrl?: string;
  readonly hyperliquidInfoUrl?: string;
  readonly orderlyBaseUrl?: string;
  /** Orderly stays offline until an Orderly Broker ID / API integration is enabled. */
  readonly orderlyEnabled?: boolean;
  readonly lighterBaseUrl?: string;
  readonly asterBaseUrl?: string;
  readonly freshMs?: number;
  readonly staleMs?: number;
  readonly venueTimeoutMs?: number;
}

class VenueFetchError extends Error {
  constructor(readonly reason: PerpsVenueErrorReason) {
    super(reason);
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

const fetchJson = (f: FetchFn, url: string, signal: AbortSignal, h: Record<string, string> = {}) =>
  reqJson(f, url, { headers: { accept: "application/json", ...h }, signal });

const postJson = (f: FetchFn, url: string, body: Record<string, unknown>, signal: AbortSignal) =>
  reqJson(f, url, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

function createMemorySwr<V>(clock: Clock, freshMs: number, staleMs: number): SwrCache<V> {
  const maxAge = Math.min(MAX_CACHE_AGE_MS, freshMs + staleMs);
  const store = new Map<string, { value: V; storedAt: number }>();
  const fresh = (k: string) => {
    const h = store.get(k);
    return h !== undefined && clock.now() - h.storedAt < maxAge ? h.value : undefined;
  };
  return {
    async get(key, load) {
      const hit = fresh(key);
      if (hit !== undefined) return hit;
      const value = await load(new AbortController().signal);
      store.set(key, { value, storedAt: clock.now() });
      return value;
    },
    peek: fresh,
    delete: (key) => void store.delete(key),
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

  async function loadVenue(v: PerpsVenueId, signal: AbortSignal): Promise<readonly PerpsMarket[]> {
    const now = options.clock.now();
    const unwrap = (r: PerpsVenueResult): readonly PerpsMarket[] => {
      if (!r.ok) throw new VenueFetchError(r.reason);
      return r.markets;
    };
    const needNonEmpty = (m: readonly PerpsMarket[] | null): readonly PerpsMarket[] => {
      if (m === null || m.length === 0) throw new VenueFetchError("bad_response");
      return m;
    };
    if (v === "pacifica") {
      const base = options.pacificaBaseUrl ?? PACIFICA_BASE_URL;
      const pFetch: FetchFn = (u, i) =>
        fetchPacifica(options.fetchFn, String(u), i ?? {}, options.pacificaApiKey);
      const [info, prices, fees] = await Promise.all([
        fetchJson(pFetch, `${base}/info`, signal),
        fetchJson(pFetch, `${base}/info/prices`, signal),
        fetchJson(pFetch, `${base}/info/fees`, signal).catch(() => null),
      ]);
      const parsed = parsePacificaMarkets(info, prices, fees, now);
      if (parsed === null) throw new VenueFetchError("bad_response");
      return parsed;
    }
    if (v === "phoenix") {
      const base = options.phoenixBaseUrl ?? PHOENIX_BASE_URL;
      const [m, s] = await Promise.all([
        fetchJson(options.fetchFn, `${base}/v1/view/exchange/markets`, signal),
        fetchJson(options.fetchFn, `${base}/v1/markets/stats/latest`, signal).catch(() => null),
      ]);
      return needNonEmpty(parsePhoenixMarkets(m, now, s));
    }
    const baseOpts = { fetchFn: options.fetchFn, now, signal };
    const optBase = (url: string | undefined) => (url !== undefined ? { baseUrl: url } : {});
    if (v === "gmtrade")
      return unwrap(await loadGmtradeMarkets({ ...baseOpts, ...optBase(options.gmtradeBaseUrl) }));
    if (v === "bulk")
      return unwrap(await loadBulkMarkets({ ...baseOpts, ...optBase(options.bulkBaseUrl) }));
    if (v === "backpack")
      return unwrap(
        await loadBackpackMarkets({ ...baseOpts, ...optBase(options.backpackBaseUrl) }),
      );
    if (v === "bullet")
      return unwrap(await loadBulletMarkets({ ...baseOpts, ...optBase(options.bulletBaseUrl) }));
    if (v === "imperial")
      return unwrap(
        await loadImperialMarkets({ ...baseOpts, ...optBase(options.imperialBaseUrl) }),
      );
    if (v === "velocity")
      return unwrap(
        await loadVelocityMarkets({
          ...baseOpts,
          ...(options.velocityDataUrl ? { dataBaseUrl: options.velocityDataUrl } : {}),
        }),
      );
    if (v === "hyperliquid") {
      const url = options.hyperliquidInfoUrl ?? HYPERLIQUID_INFO_URL;
      const raw = await postJson(options.fetchFn, url, { type: "metaAndAssetCtxs" }, signal);
      return needNonEmpty(parseHyperliquidMarkets(raw, now));
    }
    if (v === "orderly") {
      if (options.orderlyEnabled !== true) throw new VenueFetchError("unreachable");
      const base = options.orderlyBaseUrl ?? ORDERLY_BASE_URL;
      const [f, i] = await Promise.all([
        fetchJson(options.fetchFn, `${base}/v1/public/futures`, signal),
        fetchJson(options.fetchFn, `${base}/v1/public/info`, signal).catch(() => null),
      ]);
      return needNonEmpty(parseOrderlyMarkets(f, i, now));
    }
    if (v === "lighter") {
      const base = options.lighterBaseUrl ?? LIGHTER_BASE_URL;
      const [d, f] = await Promise.all([
        fetchJson(options.fetchFn, `${base}/api/v1/orderBookDetails`, signal),
        fetchJson(options.fetchFn, `${base}/api/v1/funding-rates`, signal).catch(() => null),
      ]);
      return needNonEmpty(parseLighterMarkets(d, f, now));
    }
    if (v === "aster") {
      const base = options.asterBaseUrl ?? ASTER_BASE_URL;
      const [p, e] = await Promise.all([
        fetchJson(options.fetchFn, `${base}/fapi/v1/premiumIndex`, signal),
        fetchJson(options.fetchFn, `${base}/fapi/v1/exchangeInfo`, signal).catch(() => null),
      ]);
      return needNonEmpty(parseAsterMarkets(p, e, now));
    }
    if (options.jupiterPerpsUrl) {
      const raw = await fetchJson(options.fetchFn, options.jupiterPerpsUrl, signal);
      return needNonEmpty(parseJupiterPerpsMarkets(raw, now));
    }
    const onchain = await loadJupiterPerpsOnChain({
      ...(options.rpc ? { rpc: options.rpc } : {}),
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
    const ctrl = new AbortController();
    const flightSignal = AbortSignal.any([swrSignal, ctrl.signal]);
    let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
    let inj: ReturnType<Timers["setTimeout"]> | null = null;
    try {
      return await new Promise<readonly PerpsMarket[]>((resolve, reject) => {
        const onTimeout = () => {
          ctrl.abort();
          reject(new VenueFetchError("unreachable"));
        };
        if (options.timers) inj = options.timers.setTimeout(onTimeout, venueTimeoutMs);
        else timer = globalThis.setTimeout(onTimeout, venueTimeoutMs);
        loadVenue(venue, flightSignal).then(resolve, reject);
      });
    } finally {
      if (inj !== null) options.timers?.clearTimeout(inj);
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
      return {
        ok: false,
        venue,
        reason: err instanceof VenueFetchError ? err.reason : "unreachable",
      };
    } finally {
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  return {
    fetchVenue,
    listAll: (signal, venues = ALL_PERPS_VENUES) =>
      Promise.all(venues.map((v) => fetchVenue(v, signal))),
  };
}
