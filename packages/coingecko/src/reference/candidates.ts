/**
 * Candidate pools for one leg of a fill (design 4.4 step 2, H1): first the mint's pools whose
 * address appears in the swap's account keys (the pool the swap actually touched), then the
 * reviewed pinned pool, then the mint's top 3 by GeckoTerminal's ranking. A pool that holds
 * both mints of the fill enables the pair method (H2): one pool, one age, one band. The
 * resolver passes listings already cut to pools deep enough (decision 0006), so the top 3 are
 * the top 3 that qualify.
 */
import type { Mint } from "@upb/core/model/amount";
import { MIN_REFERENCE_RESERVE_USD } from "@upb/core/report-math";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { poolReserveUsd } from "../endpoints/pools";
import type { PoolInfo, PriceFillInput } from "../types";

export const TOP_POOLS = 3;

export type CandidateOrigin = "in_tx" | "pinned" | "top";

export interface Candidate {
  address: string;
  origin: CandidateOrigin;
  /** Null for a pinned pool that is not among the mint's listed pools. */
  pool: PoolInfo | null;
}

/**
 * Decision 0006: a pool may be a reference only when GeckoTerminal reports its reserve and it is
 * at least MIN_REFERENCE_RESERVE_USD. Unknown fails, a pinned pool not in the listing included.
 */
export function deepEnough(pool: PoolInfo | null): boolean {
  const reserve = pool === null ? null : poolReserveUsd(pool);
  return reserve !== null && reserve >= MIN_REFERENCE_RESERVE_USD;
}

/** The candidates deep enough to be a reference, and whether any was refused. */
export function deepOnly(candidates: readonly Candidate[]): {
  kept: Candidate[];
  refused: boolean;
} {
  const kept = candidates.filter((c) => deepEnough(c.pool));
  return { kept, refused: kept.length < candidates.length };
}

export function holds(pool: PoolInfo, mint: Mint): boolean {
  return pool.base === mint || pool.quote === mint;
}

export function holdsBoth(pool: PoolInfo, a: Mint, b: Mint): boolean {
  return a !== b && holds(pool, a) && holds(pool, b);
}

function ordered(
  pools: readonly PoolInfo[],
  accountKeys: readonly string[],
  pinned: readonly string[],
  admitPinned: (address: string) => PoolInfo | null | undefined,
): Candidate[] {
  const keys = new Set(accountKeys);
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const add = (address: string, origin: CandidateOrigin, pool: PoolInfo | null) => {
    if (seen.has(address)) return;
    seen.add(address);
    out.push({ address, origin, pool });
  };
  for (const pool of pools) if (keys.has(pool.address)) add(pool.address, "in_tx", pool);
  for (const address of pinned) {
    const pool = admitPinned(address);
    if (pool !== undefined) add(address, "pinned", pool);
  }
  for (const pool of pools.slice(0, TOP_POOLS)) add(pool.address, "top", pool);
  return out;
}

/** Candidates for pricing `mint` in USD (usd_* methods). */
export function candidatePools(
  mint: Mint,
  pools: readonly PoolInfo[],
  accountKeys: readonly string[],
  pinned: string | null,
): Candidate[] {
  const own = pools.filter((p) => holds(p, mint));
  return ordered(own, accountKeys, pinned === null ? [] : [pinned], (address) => {
    return own.find((p) => p.address === address) ?? null;
  });
}

/**
 * Pools holding both mints (pair_* methods), from either mint's list, in the same order. A
 * pinned pool counts only when a list shows it holds both mints.
 */
export function pairPools(
  sell: Mint,
  buy: Mint,
  sellPools: readonly PoolInfo[],
  buyPools: readonly PoolInfo[],
  accountKeys: readonly string[],
  pinned: readonly (string | null)[],
): Candidate[] {
  const both: PoolInfo[] = [];
  const seen = new Set<string>();
  for (const pool of [...sellPools, ...buyPools]) {
    if (seen.has(pool.address) || !holdsBoth(pool, sell, buy)) continue;
    seen.add(pool.address);
    both.push(pool);
  }
  const pins = pinned.filter((p): p is string => p !== null);
  return ordered(both, accountKeys, pins, (address) => {
    // undefined = not admitted: a pinned pool not shown to hold both mints is not a pair pool.
    return both.find((p) => p.address === address);
  });
}

/** Why a candidate list is empty: every pool was refused for its reserve, or there is none. */
export function emptyReason(refused: boolean | undefined): "thin_pool" | "no_pool" {
  return refused === true ? "thin_pool" : "no_pool";
}

/** The pools a method may try, in order: pair pools, or one list per USD leg. */
export interface MethodCandidates {
  pair: readonly Candidate[];
  sell: readonly Candidate[];
  buy: readonly Candidate[];
  /**
   * Per list: true when a pool was left out for a reserve under the minimum or unknown (0006),
   * so an empty list reads thin_pool rather than no_pool for that list alone.
   */
  refused?: { pair: boolean; sell: boolean; buy: boolean };
  /**
   * Pools for the bought token's own USD candle in prior_trade (usd-value.ts); `buy` when
   * absent.
   */
  buyUsd?: readonly Candidate[];
  /**
   * Pools for the sold token's USD candle when the bought token's dollar value is derived
   * (usd-value.ts); `sell` when absent.
   */
  sellUsd?: readonly Candidate[];
}

/**
 * Where to read a mint's USD candle for a row's dollar value (the bought token's own, or the
 * sold token's for a derived one): first its deep listed pools that pair it with another
 * reviewed token, in listing order (a real market that trades often), then the leg's
 * candidates; at most TOP_POOLS. GeckoTerminal's listing can lead
 * with pools whose reported reserve is inflated and that rarely trade: on 2026-12-11 the first
 * ten pools listed for USDC had billions in reported reserve and no trades in 5 minutes, and the
 * eleventh was SOL/USDC, so the top pools gave only stale candles.
 */
export function usdValuePools(
  mint: Mint,
  deepPools: readonly PoolInfo[],
  legCandidates: readonly Candidate[],
): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const add = (c: Candidate) => {
    if (out.length >= TOP_POOLS || seen.has(c.address)) return;
    seen.add(c.address);
    out.push(c);
  };
  for (const pool of deepPools) {
    if (!holds(pool, mint)) continue;
    const other = pool.base === mint ? pool.quote : pool.base;
    if (other !== mint && reviewedToken(other) !== null) {
      add({ address: pool.address, origin: "top", pool });
    }
  }
  for (const candidate of legCandidates) add(candidate);
  return out;
}

/**
 * The candidate lists, keeping only pools deep enough to be a reference (decision 0006). The
 * listings are filtered before the top-3 cut, so a deep pool ranked below three thin ones is
 * still tried; a pinned pool that is not deep enough is refused.
 */
export function candidatesFor(
  input: PriceFillInput,
  pools: { sell: PoolInfo[]; buy: PoolInfo[] },
): MethodCandidates {
  const { fill, pinnedPools } = input;
  const sell = fill.sell.mint;
  const buy = fill.buy.mint;
  const pinSell = pinnedPools.get(sell) ?? null;
  const pinBuy = pinnedPools.get(buy) ?? null;
  const keys = fill.accountKeys;
  const deep = { sell: pools.sell.filter(deepEnough), buy: pools.buy.filter(deepEnough) };
  const thinListed = (holding: (p: PoolInfo) => boolean) =>
    [...pools.sell, ...pools.buy].some((p) => holding(p) && !deepEnough(p));
  const pair = deepOnly(pairPools(sell, buy, deep.sell, deep.buy, keys, [pinSell, pinBuy]));
  const sellLeg = deepOnly(candidatePools(sell, deep.sell, keys, pinSell));
  const buyLeg = deepOnly(candidatePools(buy, deep.buy, keys, pinBuy));
  return {
    pair: pair.kept,
    sell: sellLeg.kept,
    buy: buyLeg.kept,
    buyUsd: usdValuePools(buy, deep.buy, buyLeg.kept),
    sellUsd: usdValuePools(sell, deep.sell, sellLeg.kept),
    refused: {
      pair: pair.refused || thinListed((p) => holdsBoth(p, sell, buy)),
      sell: sellLeg.refused || thinListed((p) => holds(p, sell)),
      buy: buyLeg.refused || thinListed((p) => holds(p, buy)),
    },
  };
}
