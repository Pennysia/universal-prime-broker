import type { EnrichedToken } from "../../lib/market/catalog";
import type { TokenTradeInfo, TokenTradesResponse } from "../token/depth/types";

const FEATURED_SYMBOLS = ["SOL", "JUP", "RAY", "BONK", "WIF", "JTO", "PYTH", "WBTC", "WETH"];
export const ALL_TOP_COUNT = 4;

export type SideFilter = "all" | "buy" | "sell";
export type MinSizeFilter = 0 | 1000 | 10000;

export interface LiveSwapRow extends TokenTradeInfo {
  readonly symbol: string;
  readonly tokenName: string;
  readonly mint: string;
  readonly logoUrl: string | null;
}

/** Selects featured liquid Solana tokens (falling back to non-stable catalog tokens). */
export function selectQuickTokens(tokens: readonly EnrichedToken[]): EnrichedToken[] {
  const bySym = new Map(tokens.map((t) => [t.symbol.toUpperCase(), t]));
  const picked: EnrichedToken[] = [];
  for (const sym of FEATURED_SYMBOLS) {
    const match = bySym.get(sym);
    if (match !== undefined) picked.push(match);
  }
  if (picked.length < ALL_TOP_COUNT) {
    for (const t of tokens) {
      if (t.category === "stable") continue;
      if (!picked.some((p) => p.mint === t.mint)) picked.push(t);
      if (picked.length >= 6) break;
    }
  }
  return picked;
}

/** Fetches live on-chain swaps for one token from `/api/v1/tokens/:mint/trades` (fails closed). */
export async function fetchTradesForToken(
  token: EnrichedToken,
  signal: AbortSignal,
): Promise<{ readonly rows: readonly LiveSwapRow[]; readonly observedAt: number } | null> {
  try {
    const res = await fetch(`/api/v1/tokens/${encodeURIComponent(token.mint)}/trades`, {
      headers: { accept: "application/json" },
      signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as TokenTradesResponse;
    if (!Array.isArray(body.trades)) return null;
    return {
      observedAt: body.observedAt,
      rows: body.trades.map((trade) => ({
        ...trade,
        symbol: token.symbol,
        tokenName: token.name,
        mint: token.mint,
        logoUrl: token.logoUrl,
      })),
    };
  } catch {
    return null;
  }
}

/** Deduplicates, merges, and sorts live swap batches newest-first. */
export function mergeSwapBatches(
  batches: readonly { readonly rows: readonly LiveSwapRow[]; readonly observedAt: number }[],
): { readonly rows: readonly LiveSwapRow[]; readonly observedAt: number } {
  const seen = new Set<string>();
  const merged: LiveSwapRow[] = [];
  let latestObs = 0;
  for (const entry of batches) {
    if (entry.observedAt > latestObs) latestObs = entry.observedAt;
    for (const row of entry.rows) {
      const key = `${row.txHash}:${row.mint}:${row.side}:${row.volumeUsd}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(row);
    }
  }
  merged.sort((a, b) => b.blockTime - a.blockTime);
  return { rows: merged.slice(0, 80), observedAt: latestObs };
}

/** Aggregates swap count, total USD volume, buy share %, and largest swap across filtered rows. */
export function summarizeSwaps(rows: readonly LiveSwapRow[]): {
  readonly count: number;
  readonly volume: number;
  readonly buyPct: number | null;
  readonly largest: number;
} {
  let volume = 0;
  let buys = 0;
  let largest = 0;
  for (const r of rows) {
    if (r.volumeUsd !== null) {
      volume += r.volumeUsd;
      if (r.volumeUsd > largest) largest = r.volumeUsd;
    }
    if (r.side === "buy") buys += 1;
  }
  const buyPct = rows.length > 0 ? Math.round((buys / rows.length) * 100) : null;
  return { count: rows.length, volume, buyPct, largest };
}
