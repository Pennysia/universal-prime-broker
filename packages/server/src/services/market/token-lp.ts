/**
 * Live LP Rug / Injection Radar route (`GET /api/v1/tokens/:mint/lp-events`):
 * - Uses CoinGecko Analyst+ `solanaPoolLiquidityEvents(pool)` for the token's primary Solana pool.
 * - Computes 24h net LP flow (adds vs removes, largest removal) and flags significant LP drain
 *   (`>= $50k` removed within 24h).
 * - Public route (`access: "public"`), memory-only SWR cache (<= 24h), fails closed on Demo/Keyless.
 */
import type {
  LiquidityEventKind,
  SolanaLiquidityEvent,
} from "@upb/coingecko/endpoints/liquidity-events";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import {
  isAddress,
  type Mint,
  type TokenInfo,
  mint as toMint,
  type UnixMs,
} from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import { pickBestPool } from "./chart-parse";

export const TOKEN_LP_ROUTE_PATH = "/api/v1/tokens/:mint/lp-events";
export const LP_EVENTS_WINDOW_MS = 24 * 60 * 60_000;
export const LP_DRAIN_THRESHOLD_USD = 50_000;
export const LP_FRESH_MS = 120_000;
export const LP_STALE_MS = 300_000;

const MAX_EVENTS_OUT = 30;
const FUTURE_SKEW_MS = 60_000;

export interface TokenLpEventView {
  readonly id: string;
  readonly kind: LiquidityEventKind;
  readonly blockTimestamp: UnixMs | null;
  readonly txHash: string | null;
  readonly txFromAddress: string | null;
  readonly baseTokenAmount: string | null;
  readonly quoteTokenAmount: string | null;
  readonly volumeUsd: number | null;
}

export interface LargestLpRemoval {
  readonly id: string;
  readonly txHash: string | null;
  readonly volumeUsd: number;
  readonly blockTimestamp: UnixMs | null;
  readonly ageMs: number | null;
}

export interface TokenLpSummary {
  readonly windowMs: number;
  readonly addCount24h: number | null;
  readonly removeCount24h: number | null;
  readonly addedUsd24h: number | null;
  readonly removedUsd24h: number | null;
  readonly netFlowUsd24h: number | null;
  readonly largestRemoval24h: LargestLpRemoval | null;
  readonly significantDrain: boolean;
}

export interface TokenLpResponse {
  readonly mint: string;
  readonly poolAddress: string | null;
  readonly events: readonly TokenLpEventView[];
  readonly summary: TokenLpSummary;
  readonly source: "coingecko" | null;
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
}

export interface TokenLpRouteDeps {
  readonly coingecko: Partial<Pick<CoinGeckoExtras, "solanaPoolLiquidityEvents">> &
    Partial<Pick<CoinGecko, "tokenPools">>;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

function emptySummary(): TokenLpSummary {
  return {
    windowMs: LP_EVENTS_WINDOW_MS,
    addCount24h: null,
    removeCount24h: null,
    addedUsd24h: null,
    removedUsd24h: null,
    netFlowUsd24h: null,
    largestRemoval24h: null,
    significantDrain: false,
  };
}

function unavailableLp(
  targetMint: Mint,
  poolAddress: string | null,
  reason: string,
): TokenLpResponse {
  return {
    mint: targetMint,
    poolAddress,
    events: [],
    summary: emptySummary(),
    source: null,
    observedAt: null,
    reason,
  };
}

/** Computes 24h LP flow summary and drain alert flag strictly from observed events. */
export function summarizeLpEvents(
  events: readonly SolanaLiquidityEvent[],
  nowMs: UnixMs,
): TokenLpSummary {
  let addCount24h = 0;
  let removeCount24h = 0;
  let pricedAdds = 0;
  let pricedRemoves = 0;
  let addedSum = 0;
  let removedSum = 0;
  let largest: LargestLpRemoval | null = null;

  for (const ev of events) {
    if (ev.blockTimestamp === null) continue;
    const age = nowMs - ev.blockTimestamp;
    if (age < -FUTURE_SKEW_MS || age > LP_EVENTS_WINDOW_MS) continue;
    const vol =
      ev.volumeUsd !== null && Number.isFinite(ev.volumeUsd) && ev.volumeUsd >= 0
        ? ev.volumeUsd
        : null;

    if (ev.kind === "add") {
      addCount24h += 1;
      if (vol !== null) {
        pricedAdds += 1;
        addedSum += vol;
      }
    } else {
      removeCount24h += 1;
      if (vol !== null) {
        pricedRemoves += 1;
        removedSum += vol;
        if (vol > 0 && (largest === null || vol > largest.volumeUsd)) {
          largest = {
            id: ev.id,
            txHash: ev.txHash,
            volumeUsd: vol,
            blockTimestamp: ev.blockTimestamp,
            ageMs: Math.max(0, age),
          };
        }
      }
    }
  }

  const addedUsd24h = addCount24h === 0 ? 0 : pricedAdds > 0 ? addedSum : null;
  const removedUsd24h = removeCount24h === 0 ? 0 : pricedRemoves > 0 ? removedSum : null;
  const netFlowUsd24h =
    addedUsd24h !== null && removedUsd24h !== null ? addedUsd24h - removedUsd24h : null;
  const significantDrain =
    (removedUsd24h !== null && removedUsd24h >= LP_DRAIN_THRESHOLD_USD) ||
    (largest !== null && largest.volumeUsd >= LP_DRAIN_THRESHOLD_USD);

  return {
    windowMs: LP_EVENTS_WINDOW_MS,
    addCount24h,
    removeCount24h,
    addedUsd24h,
    removedUsd24h,
    netFlowUsd24h,
    largestRemoval24h: largest,
    significantDrain,
  };
}

class LpLoadError extends Error {
  constructor(
    readonly reason: string,
    readonly poolAddress: string | null = null,
  ) {
    super(reason);
  }
}

function toEventView(ev: SolanaLiquidityEvent): TokenLpEventView {
  return {
    id: ev.id,
    kind: ev.kind,
    blockTimestamp: ev.blockTimestamp,
    txHash: ev.txHash,
    txFromAddress: ev.txFromAddress,
    baseTokenAmount: ev.baseTokenAmount,
    quoteTokenAmount: ev.quoteTokenAmount,
    volumeUsd: ev.volumeUsd,
  };
}

export function createTokenLpRoute(
  deps: TokenLpRouteDeps,
): Route<unknown, unknown, TokenLpResponse | Response> {
  const pinnedByMint = new Map<string, string>();
  for (const token of deps.tokens ?? REVIEWED_TOKENS) {
    if (token.referencePool !== null && isAddress(token.referencePool)) {
      pinnedByMint.set(token.mint, token.referencePool);
    }
  }

  const swr = deps.cache.create<TokenLpResponse>("market.token_lp_events", {
    freshMs: LP_FRESH_MS,
    staleMs: LP_STALE_MS,
    maxEntries: 200,
  });

  async function resolvePool(targetMint: Mint): Promise<string | null> {
    const pinned = pinnedByMint.get(targetMint);
    if (pinned !== undefined) return pinned;
    const poolsLoader = deps.coingecko.tokenPools;
    if (poolsLoader === undefined) return null;
    const res = await poolsLoader(targetMint, "interactive").catch(() => null);
    if (res === null || !res.ok) return null;
    return pickBestPool(res.value);
  }

  return {
    method: "GET",
    path: TOKEN_LP_ROUTE_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 60, swrS: 120 },
    deadlineMs: 8_000,
    async handler(ctx) {
      const rawMint = ctx.params["mint"];
      if (rawMint === undefined || !isAddress(rawMint)) {
        throw new ApiError("bad_request", "invalid token mint address", { reason: "mint" });
      }
      const targetMint = toMint(rawMint);
      const loader = deps.coingecko.solanaPoolLiquidityEvents;
      if (loader === undefined) {
        return json(unavailableLp(targetMint, null, "unavailable"), 200, "no-store");
      }

      try {
        return await swr.get(targetMint, async () => {
          const poolAddress = await resolvePool(targetMint);
          if (poolAddress === null) throw new LpLoadError("no_pool", null);

          const res = await loader(poolAddress, "interactive").catch(() => ({
            ok: false as const,
            reason: "unreachable" as const,
            retryAt: null,
          }));
          if (!res.ok) throw new LpLoadError(res.reason, poolAddress);

          const now = deps.clock.now();
          const sorted = [...res.value.events]
            .sort((a, b) => (b.blockTimestamp ?? 0) - (a.blockTimestamp ?? 0))
            .slice(0, MAX_EVENTS_OUT);

          return {
            mint: targetMint,
            poolAddress,
            events: sorted.map(toEventView),
            summary: summarizeLpEvents(res.value.events, now),
            source: "coingecko",
            observedAt: res.value.observedAt,
            reason: null,
          };
        });
      } catch (err) {
        if (err instanceof LpLoadError) {
          return json(unavailableLp(targetMint, err.poolAddress, err.reason), 200, "no-store");
        }
        return json(unavailableLp(targetMint, null, "unreachable"), 200, "no-store");
      }
    },
  };
}
