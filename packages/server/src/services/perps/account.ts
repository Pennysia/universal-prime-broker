/**
 * Multi-venue wallet perpetuals account & open positions aggregator (`GET /api/v1/perps/account`).
 * Reads real public state from Pacifica (`/account` + `/positions`) and Phoenix Perps
 * (`/v1/trader/state/{wallet}`), failing closed per venue so partial availability works cleanly.
 * Short in-memory SWR (`freshMs: 3_000, staleMs: 10_000`); never synthesizes positions or PnL.
 */
import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import type { SwrCache, SwrCacheFactory } from "../../module";
import {
  formatSignedE6,
  parsePacificaAccount,
  parsePhoenixAccount,
  type VenueAccountResult,
} from "./account-parse";
import type { PerpsAccountResponse, PerpsVenueErrorReason, PerpsVenueId } from "./types";
import { PACIFICA_BASE_URL, type PerpsVenueRegistry, PHOENIX_BASE_URL } from "./venues";

const ACCOUNT_FRESH_MS = 3_000;
const ACCOUNT_STALE_MS = 10_000;

export interface PerpsAccountOptions {
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly venues: PerpsVenueRegistry;
  readonly cache?: SwrCacheFactory;
  readonly pacificaBaseUrl?: string;
  readonly pacificaApiKey?: Secret | null;
  readonly phoenixBaseUrl?: string;
}

export interface PerpsAccountLoader {
  load(wallet: string, signal?: AbortSignal): Promise<PerpsAccountResponse | null>;
}

const failedVenue = (venue: PerpsVenueId, reason: PerpsVenueErrorReason): VenueAccountResult => ({
  status: { venue, ok: false, reason },
  collateralE6: 0n,
  unrealizedPnlE6: 0n,
  positions: [],
});

const emptyVenue = (venue: PerpsVenueId): VenueAccountResult => ({
  status: {
    venue,
    ok: true,
    initialized: false,
    collateralUsd: "0",
    unrealizedPnlUsd: "0",
    positionCount: 0,
  },
  collateralE6: 0n,
  unrealizedPnlE6: 0n,
  positions: [],
});

function createMemorySwr<V>(clock: Clock, maxAge: number): SwrCache<V> {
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
    delete: (key) => void store.delete(key),
  };
}

export function createPerpsAccountLoader(options: PerpsAccountOptions): PerpsAccountLoader {
  const cache =
    options.cache !== undefined
      ? options.cache.create<PerpsAccountResponse>("perps.account", {
          freshMs: ACCOUNT_FRESH_MS,
          staleMs: ACCOUNT_STALE_MS,
          maxEntries: 64,
        })
      : createMemorySwr<PerpsAccountResponse>(options.clock, ACCOUNT_FRESH_MS + ACCOUNT_STALE_MS);

  async function loadPacifica(wallet: string, signal: AbortSignal): Promise<VenueAccountResult> {
    const base = options.pacificaBaseUrl ?? PACIFICA_BASE_URL;
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.pacificaApiKey != null) headers["PF-API-KEY"] = options.pacificaApiKey.reveal();

    let accRes: Response;
    let posRes: Response;
    try {
      [accRes, posRes] = await Promise.all([
        options.fetchFn(`${base}/account?account=${encodeURIComponent(wallet)}`, {
          headers,
          signal,
        }),
        options.fetchFn(`${base}/positions?account=${encodeURIComponent(wallet)}`, {
          headers,
          signal,
        }),
      ]);
    } catch {
      return failedVenue("pacifica", "unreachable");
    }
    if (accRes.status === 429 || posRes.status === 429)
      return failedVenue("pacifica", "rate_limited");
    if (accRes.status === 404) return emptyVenue("pacifica");
    if (!accRes.ok || !posRes.ok) return failedVenue("pacifica", "unreachable");

    let accJson: unknown;
    let posJson: unknown;
    try {
      [accJson, posJson] = await Promise.all([accRes.json(), posRes.json()]);
    } catch {
      return failedVenue("pacifica", "bad_response");
    }

    const markBySymbol = new Map<string, string>();
    const mRes = await options.venues.fetchVenue("pacifica", signal);
    if (mRes.ok) {
      for (const m of mRes.markets) markBySymbol.set(m.symbol, m.markPriceUsd);
    }
    return (
      parsePacificaAccount(accJson, posJson, markBySymbol) ??
      failedVenue("pacifica", "bad_response")
    );
  }

  async function loadPhoenix(wallet: string, signal: AbortSignal): Promise<VenueAccountResult> {
    const base = options.phoenixBaseUrl ?? PHOENIX_BASE_URL;
    let res: Response;
    try {
      res = await options.fetchFn(`${base}/v1/trader/state/${encodeURIComponent(wallet)}`, {
        headers: { accept: "application/json" },
        signal,
      });
    } catch {
      return failedVenue("phoenix", "unreachable");
    }
    if (res.status === 429) return failedVenue("phoenix", "rate_limited");
    if (res.status === 404) return emptyVenue("phoenix");
    if (!res.ok) return failedVenue("phoenix", "unreachable");

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return failedVenue("phoenix", "bad_response");
    }
    return parsePhoenixAccount(json) ?? failedVenue("phoenix", "bad_response");
  }

  return {
    async load(wallet, signal) {
      try {
        return await cache.get(wallet, async (cacheSignal) => {
          const combined = signal ? AbortSignal.any([signal, cacheSignal]) : cacheSignal;
          const results = await Promise.all([
            loadPacifica(wallet, combined),
            loadPhoenix(wallet, combined),
          ]);
          if (results.every((r) => !r.status.ok)) throw new Error("all_venues_failed");
          const totalCollateralE6 = results.reduce((sum, r) => sum + r.collateralE6, 0n);
          const totalUpnlE6 = results.reduce((sum, r) => sum + r.unrealizedPnlE6, 0n);
          return {
            wallet,
            totalCollateralUsd: formatSignedE6(totalCollateralE6),
            totalUnrealizedPnlUsd: formatSignedE6(totalUpnlE6),
            positions: results.flatMap((r) => r.positions),
            venues: results.map((r) => r.status),
            observedAt: options.clock.now(),
          };
        });
      } catch {
        return null;
      }
    },
  };
}
