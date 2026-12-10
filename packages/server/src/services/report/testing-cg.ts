/**
 * A constructed CoinGecko for the report tests (imported only from *.test.ts). Candles are
 * made up from one mid price per (pool, currency, token) with a ±0.1 % high/low, aligned to
 * the query exactly as GeckoTerminal answers it (period starts, up to the open candle). No
 * CoinGecko data is captured or stored (ADR 0004). priceFill is the real library function.
 */
import { PLAN_PROFILES } from "@upb/coingecko/plan";
import { priceFill } from "@upb/coingecko/reference/price-fill";
import type {
  Candle,
  CandleQuery,
  CgCounters,
  CgFailure,
  CgResult,
  CoinGecko,
  PlanState,
  PoolInfo,
} from "@upb/coingecko/types";
import { type Mint, priceE18, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { PlanId } from "@upb/core/model/report";
import type { Clock } from "@upb/core/model/runtime";

const INTERVAL = { second: 1_000, minute: 60_000 } as const;

export interface FakeCgOptions {
  clock: Clock;
  plan?: PlanId;
  /** A non-resolved plan state, to test fail-closed paths. */
  state?: PlanState;
  pools: Readonly<Record<string, PoolInfo[]>>;
  /** Mid price per `${pool}|${currency}|${token}`, in whole quote units per whole token. */
  mids: Readonly<Record<string, number>>;
  /** A failure for a candle query, or null to answer it. */
  failCandles?: (query: CandleQuery) => { reason: CgFailure; retryAt: UnixMs | null } | null;
  dayRemaining?: number | null;
}

export interface FakeCoinGecko extends CoinGecko {
  candleCalls: CandleQuery[];
  poolCalls: Mint[];
}

export function midKey(pool: string, currency: "usd" | "token", token: Mint): string {
  return `${pool}|${currency}|${token}`;
}

export function pool(address: string, base: Mint, quote: Mint): PoolInfo {
  return { address, dex: "constructed", base, quote, reserveUsd: "1000000" };
}

function e18(mid: number, ppm: bigint) {
  return priceE18((BigInt(Math.round(mid * 1_000_000)) * 10n ** 12n * ppm) / 1_000_000n);
}

function candlesFor(query: CandleQuery, mid: number, now: number): Candle[] {
  const interval = INTERVAL[query.timeframe];
  const last = Math.min(Math.floor(query.beforeMs / interval), Math.floor(now / interval));
  const out: Candle[] = [];
  for (let i = query.limit - 1; i >= 0; i -= 1) {
    const start = (last - i) * interval;
    if (start < 0) continue;
    out.push({
      start: unixMs(start),
      open: e18(mid, 1_000_000n),
      high: e18(mid, 1_001_000n),
      low: e18(mid, 999_000n),
      close: e18(mid, 1_000_000n),
    });
  }
  return out;
}

export function fakeCoinGecko(options: FakeCgOptions): FakeCoinGecko {
  const { clock } = options;
  const profile = PLAN_PROFILES[options.plan ?? "keyless"];
  const candleCalls: CandleQuery[] = [];
  const poolCalls: Mint[] = [];
  const fail = <T>(reason: CgFailure, retryAt: UnixMs | null = null): CgResult<T> => ({
    ok: false,
    reason,
    retryAt,
  });
  const tokenPools: CoinGecko["tokenPools"] = async (mint) => {
    poolCalls.push(mint);
    const list = options.pools[mint];
    return list === undefined ? fail("not_found") : { ok: true, value: list };
  };
  const candles: CoinGecko["candles"] = async (query) => {
    candleCalls.push(query);
    const failure = options.failCandles?.(query) ?? null;
    if (failure !== null) return fail(failure.reason, failure.retryAt);
    const mid = options.mids[midKey(query.pool, query.currency, query.token)];
    const info = Object.values(options.pools)
      .flat()
      .find((p) => p.address === query.pool);
    if (mid === undefined || info === undefined) return fail("not_found");
    const other = info.base === query.token ? info.quote : info.base;
    return {
      ok: true,
      value: {
        query,
        base: query.token,
        quote: query.currency === "usd" ? "usd" : other,
        candles: candlesFor(query, mid, clock.now()),
        fetchedAt: clock.now(),
      },
    };
  };
  const counters = (): CgCounters[] => [
    {
      host: "onchain",
      calls: candleCalls.length + poolCalls.length,
      rateLimited: 0,
      errors: 0,
      minuteRemaining: 1,
      dayRemaining: options.dayRemaining ?? null,
    },
  ];
  return {
    candleCalls,
    poolCalls,
    plan: () => options.state ?? { state: "resolved", profile, resolvedAt: clock.now() },
    shopPrices: async () => new Map(),
    tokenPools,
    candles,
    priceFill: (input) => priceFill(input, { profile, clock, pools: tokenPools, candles }),
    attribution: () => [],
    counters,
    start: async () => undefined,
    stop: async () => undefined,
  };
}
