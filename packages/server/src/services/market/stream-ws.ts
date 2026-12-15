/**
 * CoinGecko Pro WebSocket `G1` (`OnchainSimpleTokenPrice`) multiplexer for `GET /api/v1/stream`.
 * Shares one upstream subscription per distinct Solana mint across N SSE clients, keeps a
 * bounded in-memory latest-tick cache (evicted <= 5 m, never persisted), and degrades cleanly
 * to REST `shopPrices` polling whenever WS is disabled, connecting, or disconnected.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import type { CgWebSocketClient } from "@upb/coingecko/ws";
import type { CgWsTokenPriceEvent } from "@upb/coingecko/ws-parse";
import { toDecimalString } from "@upb/core/decimal";
import { isAddress, type Mint, type UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { Schema } from "../../http/types";
import type { StreamMarketEvent, StreamMarketPrice } from "./types";

const SOLANA_PREFIX = "solana:";
const MAX_QUERY_MINTS = 50;
export const WS_CACHE_MAX_ENTRIES = 512;
export const WS_CACHE_MAX_AGE_MS = 5 * 60_000;

export interface StreamQuery {
  mints: readonly Mint[] | null;
}

export const streamQuerySchema: Schema<StreamQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const record = input as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "mints") return { ok: false, issues: [`unknown query parameter: ${key}`] };
    }
    const rawMints = record["mints"];
    if (rawMints === undefined) return { ok: true, value: { mints: null } };
    if (typeof rawMints !== "string" || rawMints.trim() === "") {
      return { ok: false, issues: ["mints must be a comma-separated list of Solana addresses"] };
    }
    const parts = rawMints.split(",").map((part) => part.trim());
    if (parts.length > MAX_QUERY_MINTS) {
      return { ok: false, issues: [`at most ${MAX_QUERY_MINTS} mints allowed`] };
    }
    const unique: Mint[] = [];
    const seen = new Set<string>();
    for (const part of parts) {
      if (!isAddress(part)) return { ok: false, issues: ["mints contains an invalid address"] };
      if (!seen.has(part)) {
        seen.add(part);
        unique.push(part as Mint);
      }
    }
    return { ok: true, value: { mints: unique } };
  },
};

export async function loadCoingeckoMarketEvent(
  coingecko: Pick<CoinGecko, "shopPrices">,
  mints: readonly Mint[],
  clock: Clock,
): Promise<StreamMarketEvent> {
  if (mints.length === 0) {
    return { prices: [], observedAt: clock.now(), source: "coingecko", reason: null };
  }
  const emptyPrices = () => mints.map((m) => ({ mint: m, priceUsd: null, observedAt: null }));
  try {
    const map = await coingecko.shopPrices(mints);
    let newest: UnixMs | null = null;
    const prices: StreamMarketPrice[] = mints.map((m) => {
      const obs = map.get(m) ?? null;
      if (obs === null || obs.value.quote !== "usd") {
        return { mint: m, priceUsd: null, observedAt: null };
      }
      const priceUsd = Number(toDecimalString(obs.value.value, 18));
      if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
        return { mint: m, priceUsd: null, observedAt: null };
      }
      const at = obs.observedAt ?? obs.fetchedAt;
      if (newest === null || at > newest) newest = at;
      return { mint: m, priceUsd, observedAt: at };
    });
    if (newest === null) {
      return { prices, observedAt: null, source: null, reason: "prices_unavailable" };
    }
    return { prices, observedAt: newest, source: "coingecko", reason: null };
  } catch {
    return {
      prices: emptyPrices(),
      observedAt: null,
      source: null,
      reason: "upstream_unavailable",
    };
  }
}

export type MarketStreamTransport = "ws" | "polling";

export interface MarketWsBridgeOptions {
  readonly ws: CgWebSocketClient | undefined;
  readonly clock: Clock;
  readonly onMintTick: (mint: Mint, observedAt: UnixMs) => void;
}

export interface MarketWsBridge {
  /** True only while upstream CoinGecko Pro WS is open and actively receiving ticks. */
  isLive(): boolean;
  /** Synchronizes upstream G1 subscriptions to match the exact union of connected SSE mints. */
  sync(mints: readonly Mint[]): void;
  /** Seeds latest-tick cache from a REST `shopPrices` snapshot so partial WS updates stay whole. */
  seedFromRest(event: StreamMarketEvent): void;
  /** Builds a fail-closed event for one SSE client's mint slice from fresh in-memory ticks. */
  snapshotFor(mints: readonly Mint[], fallbackObservedAt: UnixMs): StreamMarketEvent;
  /** Unsubscribes all G1 listeners (without stopping a shared WS client). */
  clear(): void;
  /** Current number of distinct upstream G1 mint subscriptions held by this bridge. */
  subscriptionCount(): number;
}

export function createMarketWsBridge(options: MarketWsBridgeOptions): MarketWsBridge {
  const { ws, clock, onMintTick } = options;
  const subs = new Map<Mint, () => void>();
  const latest = new Map<Mint, StreamMarketPrice>();

  const setCached = (mint: Mint, price: StreamMarketPrice): void => {
    if (latest.has(mint)) latest.delete(mint);
    latest.set(mint, price);
    if (latest.size > WS_CACHE_MAX_ENTRIES) {
      const oldest = latest.keys().next().value;
      if (oldest !== undefined) latest.delete(oldest);
    }
  };

  const getFresh = (mint: Mint, now: UnixMs): StreamMarketPrice => {
    const hit = latest.get(mint);
    if (
      hit === undefined ||
      hit.priceUsd === null ||
      hit.observedAt === null ||
      now - hit.observedAt > WS_CACHE_MAX_AGE_MS
    ) {
      if (hit !== undefined) latest.delete(mint);
      return { mint, priceUsd: null, observedAt: null };
    }
    return hit;
  };

  const handleTick = (ev: CgWsTokenPriceEvent): void => {
    if (ev.network !== "solana" || !isAddress(ev.tokenAddress)) return;
    if (!Number.isFinite(ev.priceUsd) || ev.priceUsd <= 0) return;
    const mint = ev.tokenAddress as Mint;
    setCached(mint, { mint, priceUsd: ev.priceUsd, observedAt: ev.ts });
    onMintTick(mint, ev.ts);
  };

  const clear = (): void => {
    for (const unsub of subs.values()) unsub();
    subs.clear();
  };

  return {
    isLive(): boolean {
      return ws !== undefined && ws.state().status === "open" && subs.size > 0;
    },

    sync(mints: readonly Mint[]): void {
      if (ws === undefined || mints.length === 0) {
        clear();
        return;
      }
      const st = ws.state();
      if (st.status === "idle" || st.status === "stopped") {
        ws.start();
      }
      if (ws.state().status === "disabled") {
        clear();
        return;
      }
      const wanted = new Set<Mint>(mints);
      for (const [mint, unsub] of subs) {
        if (!wanted.has(mint)) {
          unsub();
          subs.delete(mint);
        }
      }
      for (const mint of wanted) {
        if (!subs.has(mint)) {
          const unsub = ws.subscribeTokenPrice(`${SOLANA_PREFIX}${mint}`, handleTick);
          subs.set(mint, unsub);
        }
      }
    },

    seedFromRest(event: StreamMarketEvent): void {
      if (event.reason !== null) return;
      for (const item of event.prices) {
        if (
          isAddress(item.mint) &&
          item.priceUsd !== null &&
          Number.isFinite(item.priceUsd) &&
          item.priceUsd > 0 &&
          item.observedAt !== null
        ) {
          const prev = latest.get(item.mint as Mint);
          if (
            prev === undefined ||
            prev.observedAt === null ||
            item.observedAt >= prev.observedAt
          ) {
            setCached(item.mint as Mint, item);
          }
        }
      }
    },

    snapshotFor(mints: readonly Mint[], fallbackObservedAt: UnixMs): StreamMarketEvent {
      const now = clock.now();
      let newest: UnixMs | null = null;
      const prices: StreamMarketPrice[] = mints.map((m) => {
        const entry = getFresh(m, now);
        if (entry.observedAt !== null && (newest === null || entry.observedAt > newest)) {
          newest = entry.observedAt;
        }
        return entry;
      });
      if (newest === null) {
        return {
          prices,
          observedAt: null,
          source: null,
          reason: "prices_unavailable",
        };
      }
      return {
        prices,
        observedAt: newest ?? fallbackObservedAt,
        source: "coingecko",
        reason: null,
      };
    },

    clear,
    subscriptionCount: () => subs.size,
  };
}
