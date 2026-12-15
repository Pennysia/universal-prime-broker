/**
 * Multi-venue wallet perpetuals account & open positions aggregator (`GET /api/v1/perps/account`).
 * Reads real public state from Pacifica (`/account` + `/positions`), Phoenix Perps
 * (`/v1/trader/state/{wallet}`), and Jupiter Perps (on-chain Anchor `Position` PDAs), failing
 * closed per venue so partial availability works cleanly. Short in-memory SWR
 * (`freshMs: 3_000, staleMs: 10_000`); never synthesizes positions or PnL.
 */
import { lamports as toLamports } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import { deriveAllJupiterPositions } from "@upb/solana/perps/jupiter-position";
import type { AccountInfo, Address, Rpc } from "@upb/solana/types";
import type { SwrCache, SwrCacheFactory } from "../../module";
import {
  formatSignedE6,
  parseJupiterPositions,
  parsePacificaAccount,
  parsePhoenixAccount,
  type VenueAccountResult,
} from "./account-parse";
import { loadBulkAccount } from "./adapters/bulk-account";
import { loadGmtradeAccount } from "./adapters/gmtrade-account";
import { fetchPacifica } from "./pacifica-http";
import type { PerpsAccountResponse, PerpsVenueErrorReason, PerpsVenueId } from "./types";
import { PACIFICA_BASE_URL, type PerpsVenueRegistry, PHOENIX_BASE_URL } from "./venues";

const ACCOUNT_FRESH_MS = 3_000;
const ACCOUNT_STALE_MS = 10_000;

export interface PerpsAccountOptions {
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly venues: PerpsVenueRegistry;
  readonly rpc?: Pick<Rpc, "getMultipleAccounts">;
  readonly fallbackRpcUrl?: string;
  readonly cache?: SwrCacheFactory;
  readonly pacificaBaseUrl?: string;
  readonly pacificaApiKey?: Secret | null;
  readonly phoenixBaseUrl?: string;
  readonly bulkBaseUrl?: string;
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
    const init: RequestInit = { headers: { accept: "application/json" }, signal };

    let accRes: Response;
    let posRes: Response;
    try {
      [accRes, posRes] = await Promise.all([
        fetchPacifica(
          options.fetchFn,
          `${base}/account?account=${encodeURIComponent(wallet)}`,
          init,
          options.pacificaApiKey,
        ),
        fetchPacifica(
          options.fetchFn,
          `${base}/positions?account=${encodeURIComponent(wallet)}`,
          init,
          options.pacificaApiKey,
        ),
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

  async function fetchAccountsFallback(
    addresses: readonly Address[],
    signal: AbortSignal,
  ): Promise<readonly (AccountInfo | null)[] | null> {
    if (options.fallbackRpcUrl === undefined) return null;
    const res = await options.fetchFn(options.fallbackRpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getMultipleAccounts",
        params: [addresses, { encoding: "base64", commitment: "confirmed" }],
      }),
      signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      result?: {
        value?: ({
          data?: [string, string];
          owner?: string;
          lamports?: number;
          executable?: boolean;
        } | null)[];
      };
    };
    const values = json.result?.value;
    if (!Array.isArray(values) || values.length < addresses.length) return null;
    return values.map((v, i) => {
      if (v == null || !Array.isArray(v.data) || typeof v.data[0] !== "string") return null;
      const buf = Buffer.from(v.data[0], "base64");
      const data = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      return {
        address: addresses[i] as Address,
        owner: (v.owner ?? "") as Address,
        lamports: toLamports(BigInt(v.lamports ?? 0)),
        executable: Boolean(v.executable),
        data,
        space: BigInt(data.length),
      };
    });
  }

  async function loadJupiterPerps(
    wallet: string,
    signal: AbortSignal,
  ): Promise<VenueAccountResult> {
    let slots: Awaited<ReturnType<typeof deriveAllJupiterPositions>>;
    try {
      slots = await deriveAllJupiterPositions(wallet as Address);
    } catch {
      return failedVenue("jupiter_perps", "bad_response");
    }
    const addresses = slots.map((s) => s.address);
    let accounts: readonly (AccountInfo | null)[] | null = null;
    if (options.rpc !== undefined) {
      try {
        accounts = await options.rpc.getMultipleAccounts(addresses);
      } catch {
        accounts = null;
      }
    }
    if (accounts === null && options.fallbackRpcUrl !== undefined) {
      try {
        accounts = await fetchAccountsFallback(addresses, signal);
      } catch {
        accounts = null;
      }
    }
    if (accounts === null) return failedVenue("jupiter_perps", "unreachable");

    const markBySymbol = new Map<string, string>();
    const mRes = await options.venues.fetchVenue("jupiter_perps", signal);
    if (mRes.ok) {
      for (const m of mRes.markets) markBySymbol.set(m.symbol, m.markPriceUsd);
    }
    return parseJupiterPositions(slots, accounts, markBySymbol);
  }

  async function loadBulk(wallet: string, signal: AbortSignal): Promise<VenueAccountResult> {
    const markBySymbol = new Map<string, string>();
    const mRes = await options.venues.fetchVenue("bulk", signal);
    if (mRes.ok) for (const m of mRes.markets) markBySymbol.set(m.symbol, m.markPriceUsd);
    return loadBulkAccount({
      fetchFn: options.fetchFn,
      wallet,
      signal,
      markBySymbol,
      ...(options.bulkBaseUrl !== undefined ? { baseUrl: options.bulkBaseUrl } : {}),
    });
  }

  async function loadGmtrade(wallet: string, signal: AbortSignal): Promise<VenueAccountResult> {
    const mRes = await options.venues.fetchVenue("gmtrade", signal);
    return loadGmtradeAccount({
      wallet: wallet as Address,
      markets: mRes.ok ? mRes.markets : [],
      ...(options.rpc ? { rpc: options.rpc } : {}),
    });
  }

  return {
    async load(wallet, signal) {
      try {
        return await cache.get(wallet, async (cacheSignal) => {
          const combined = signal ? AbortSignal.any([signal, cacheSignal]) : cacheSignal;
          const loaders: Promise<VenueAccountResult>[] = [
            loadPacifica(wallet, combined),
            loadPhoenix(wallet, combined),
            loadBulk(wallet, combined),
            ...(options.rpc ? [loadGmtrade(wallet, combined)] : []),
            ...(options.rpc || options.fallbackRpcUrl ? [loadJupiterPerps(wallet, combined)] : []),
          ];
          const results = await Promise.all(loaders);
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
