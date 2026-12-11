/**
 * Multi-tier USDC price-impact depth ladder (`100`, `1_000`, `10_000`, `50_000` USDC).
 * Quotes each tier against enabled wallet-free providers using exact `bigint` amounts and
 * computes price impact in basis points relative to the smallest available tier. Unavailable
 * tiers are reported cleanly without synthesizing quotes.
 */
import { ceilDiv } from "@upb/core/bps";
import { type Mint, type Raw, mint as toMint, raw as toRaw } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";
import type { Clock, FetchFn, Logger, Timers } from "@upb/core/model/runtime";
import type { Provider, ProviderRegistry } from "@upb/sources/types";
import type { SwrCacheFactory } from "../../module";
import type { DepthTier, TokenDepthResponse } from "./types";

export const USDC_MINT: Mint = toMint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDC_UNIT = 1_000_000n;

export const DEPTH_TIERS_USD = [100, 1_000, 10_000, 50_000] as const;
export const DEPTH_SLIPPAGE_BPS = 50;
export const DEPTH_FRESH_MS = 30_000;
export const DEPTH_STALE_MS = 2 * 60_000;
export const DEPTH_QUOTE_TIMEOUT_MS = 5_000;

interface TierBest {
  sizeUsd: number;
  amountIn: Raw;
  out: Raw;
  provider: ProviderId;
}

/**
 * Price impact in basis points comparing `tier` execution rate against `baseline` execution
 * rate using exact `bigint` arithmetic: `ceil(((expected - actual) * 10_000) / expected)`.
 * Positive = worse price at larger size. Returns null if baseline has non-positive output.
 */
export function computeImpactBps(
  baseline: { amountIn: bigint; out: bigint },
  tier: { amountIn: bigint; out: bigint },
): number | null {
  if (baseline.amountIn <= 0n || baseline.out <= 0n || tier.amountIn <= 0n || tier.out <= 0n) {
    return null;
  }
  const expected = baseline.out * tier.amountIn;
  const actual = tier.out * baseline.amountIn;
  const bps = ceilDiv((expected - actual) * 10_000n, expected);
  return Number(bps);
}

function unavailableTiers(): DepthTier[] {
  return DEPTH_TIERS_USD.map((sizeUsd) => ({
    sizeUsd,
    outRaw: null,
    impactBps: null,
    provider: null,
    available: false,
  }));
}

async function quoteTier(
  targetMint: Mint,
  sizeUsd: number,
  providers: readonly Provider[],
  deps: { fetch: FetchFn; clock: Clock; log: Logger; timers: Timers; timeoutMs: number },
  signal: AbortSignal,
): Promise<TierBest | null> {
  const amountIn = toRaw(BigInt(sizeUsd) * USDC_UNIT);
  const controller = new AbortController();
  const timer = deps.timers.setTimeout(() => {
    controller.abort(new DOMException("depth quote timeout", "TimeoutError"));
  }, deps.timeoutMs);
  const combined = AbortSignal.any([signal, controller.signal]);

  try {
    const settled = await Promise.allSettled(
      providers.map((provider) =>
        provider.quote(
          {
            sell: USDC_MINT,
            buy: targetMint,
            amount: amountIn,
            slippageBps: DEPTH_SLIPPAGE_BPS,
            taker: null,
          },
          { fetch: deps.fetch, clock: deps.clock, log: deps.log, signal: combined },
        ),
      ),
    );

    let best: TierBest | null = null;
    for (const outcome of settled) {
      if (outcome.status !== "fulfilled" || !outcome.value.ok) continue;
      const quote = outcome.value.quote;
      if (quote.out <= 0n) continue;
      if (best === null || quote.out > best.out) {
        best = { sizeUsd, amountIn, out: quote.out, provider: quote.provider };
      }
    }
    return best;
  } finally {
    deps.timers.clearTimeout(timer);
  }
}

export interface DepthLoaderDeps {
  providers: ProviderRegistry;
  fetch: FetchFn;
  cache: SwrCacheFactory;
  clock: Clock;
  timers: Timers;
  log: Logger;
  timeoutMs?: number;
}

export interface DepthLoader {
  load(mint: Mint, signal?: AbortSignal): Promise<TokenDepthResponse>;
}

class AllTiersUnavailableError extends Error {
  readonly response: TokenDepthResponse;
  constructor(response: TokenDepthResponse) {
    super("all depth tiers unavailable");
    this.response = response;
  }
}

export function createDepthLoader(deps: DepthLoaderDeps): DepthLoader {
  const { providers, fetch, clock, timers, log } = deps;
  const timeoutMs = deps.timeoutMs ?? DEPTH_QUOTE_TIMEOUT_MS;

  const swr = deps.cache.create<TokenDepthResponse>("market.depth", {
    freshMs: DEPTH_FRESH_MS,
    staleMs: DEPTH_STALE_MS,
    maxEntries: 200,
  });

  return {
    async load(targetMint, signal) {
      if (targetMint === USDC_MINT) {
        return {
          mint: targetMint,
          quoteMint: USDC_MINT,
          tiers: unavailableTiers(),
          observedAt: clock.now(),
          source: "providers",
        };
      }

      const eligible = providers.list().filter((provider) => !provider.needsWallet);
      if (eligible.length === 0) {
        return {
          mint: targetMint,
          quoteMint: USDC_MINT,
          tiers: unavailableTiers(),
          observedAt: clock.now(),
          source: "providers",
        };
      }

      try {
        return await swr.get(targetMint, async (cacheSignal) => {
          const combined =
            signal === undefined ? cacheSignal : AbortSignal.any([signal, cacheSignal]);
          const results = await Promise.all(
            DEPTH_TIERS_USD.map((sizeUsd) =>
              quoteTier(
                targetMint,
                sizeUsd,
                eligible,
                { fetch, clock, log, timers, timeoutMs },
                combined,
              ),
            ),
          );

          const baseline = results.find((entry): entry is TierBest => entry !== null) ?? null;
          const tiers: DepthTier[] = DEPTH_TIERS_USD.map((sizeUsd, index) => {
            const best = results[index] ?? null;
            if (best === null || baseline === null) {
              return {
                sizeUsd,
                outRaw: null,
                impactBps: null,
                provider: null,
                available: false,
              };
            }
            return {
              sizeUsd,
              outRaw: best.out.toString(),
              impactBps: computeImpactBps(baseline, best),
              provider: best.provider,
              available: true,
            };
          });

          const response: TokenDepthResponse = {
            mint: targetMint,
            quoteMint: USDC_MINT,
            tiers,
            observedAt: clock.now(),
            source: "providers",
          };
          if (baseline === null) {
            throw new AllTiersUnavailableError(response);
          }
          return response;
        });
      } catch (thrown) {
        if (thrown instanceof AllTiersUnavailableError) {
          return thrown.response;
        }
        return {
          mint: targetMint,
          quoteMint: USDC_MINT,
          tiers: unavailableTiers(),
          observedAt: clock.now(),
          source: "providers",
        };
      }
    },
  };
}
