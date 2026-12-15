/**
 * Pool trades parsing and token-wide (`scope=all-pools`) trades loader for `pools.ts`:
 * routes all-pools trades through CoinGecko client/budget (`cg.solanaTokenTrades`) with strict
 * anomalous-row filtering and fail-closed fallback reasons on Demo/Keyless (`plan_error`).
 */
import type { SolanaTokenTrade, TokenTradesLoader } from "@upb/coingecko/endpoints/token-market";
import { isAddress, type Mint, type UnixMs, unixMs } from "@upb/core/model/amount";
import { asNonEmptyString, asRecord, parseNonNegNumber, parsePosNumber } from "./http";
import type { TokenTradeInfo, TokenTradesResponse } from "./types";

export type TradesScope = "pool" | "all-pools";

export interface TradesLoadOptions {
  readonly scope?: TradesScope;
  readonly signal?: AbortSignal;
}

export interface ScopedTokenTradesResponse extends TokenTradesResponse {
  readonly scope?: TradesScope;
  readonly requestedScope?: TradesScope;
  readonly scopeFallbackReason?: string | null;
}

const DECIMAL_AMOUNT = /^\d+(?:\.\d+)?$/;

/** Parses optional `?scope=` query parameter; defaults omitted/empty to `"pool"`. */
export function parseTradesScope(raw: unknown): TradesScope | null {
  if (raw === undefined || raw === "" || raw === "pool") return "pool";
  if (raw === "all-pools") return "all-pools";
  return null;
}

/**
 * Parses GeckoTerminal `/pools/{pool}/trades` strictly for trades involving `mint`.
 * Returns null if the response envelope or any item lacks valid attributes. Skips anomalous
 * trades and derives `priceUsd` strictly from reported USD volume and token amount.
 */
export function parsePoolTrades(
  json: unknown,
  mint: Mint,
  poolAddress: string,
  max = 50,
): TokenTradeInfo[] | null {
  const data = asRecord(json)?.["data"];
  if (!Array.isArray(data)) return null;

  const trades: TokenTradeInfo[] = [];
  for (const item of data) {
    const attrs = asRecord(asRecord(item)?.["attributes"]);
    if (attrs === null) return null;
    if (attrs["is_anomalous"] === true) continue;

    const fromMint = asNonEmptyString(attrs["from_token_address"]);
    const toMint = asNonEmptyString(attrs["to_token_address"]);
    if (fromMint === null || toMint === null || !isAddress(fromMint) || !isAddress(toMint)) {
      continue;
    }

    const side: "buy" | "sell" | null = fromMint === mint ? "sell" : toMint === mint ? "buy" : null;
    const txHash = asNonEmptyString(attrs["tx_hash"]);
    const timestamp = asNonEmptyString(attrs["block_timestamp"]);
    const fromAmount = asNonEmptyString(attrs["from_token_amount"]);
    const toAmount = asNonEmptyString(attrs["to_token_amount"]);
    if (
      side === null ||
      txHash === null ||
      timestamp === null ||
      fromAmount === null ||
      toAmount === null ||
      !DECIMAL_AMOUNT.test(fromAmount) ||
      !DECIMAL_AMOUNT.test(toAmount)
    ) {
      continue;
    }

    const parsedMs = Date.parse(timestamp);
    if (!Number.isFinite(parsedMs) || parsedMs <= 0) continue;

    const volumeUsd = parseNonNegNumber(attrs["volume_in_usd"]);
    const tokenQty = parsePosNumber(side === "sell" ? fromAmount : toAmount);
    const derived =
      volumeUsd !== null && volumeUsd > 0 && tokenQty !== null ? volumeUsd / tokenQty : null;

    trades.push({
      txHash,
      blockTime: unixMs(Math.floor(parsedMs / 1000) * 1000),
      side,
      volumeUsd,
      priceUsd: derived !== null && Number.isFinite(derived) ? derived : null,
      fromAmount,
      toAmount,
      poolAddress,
    });
  }

  trades.sort((a, b) => b.blockTime - a.blockTime);
  return trades.slice(0, max);
}

/** Converts CoinGecko token-wide trades to `TokenTradeInfo[]`, skipping anomalous/malformed rows. */
export function mapTokenTrades(
  rawTrades: readonly SolanaTokenTrade[],
  mint: Mint,
  max = 50,
): TokenTradeInfo[] {
  const out: TokenTradeInfo[] = [];
  for (const t of rawTrades) {
    if (t.anomalous) continue;
    if (
      t.fromTokenAmount === null ||
      t.toTokenAmount === null ||
      !DECIMAL_AMOUNT.test(t.fromTokenAmount) ||
      !DECIMAL_AMOUNT.test(t.toTokenAmount)
    ) {
      continue;
    }
    const side: "buy" | "sell" =
      t.fromTokenAddress === mint ? "sell" : t.toTokenAddress === mint ? "buy" : t.kind;
    const tokenQty = parsePosNumber(side === "sell" ? t.fromTokenAmount : t.toTokenAmount);
    const derived =
      t.volumeUsd !== null && t.volumeUsd > 0 && tokenQty !== null ? t.volumeUsd / tokenQty : null;

    out.push({
      txHash: t.txHash,
      blockTime: unixMs(Math.floor(t.blockTimestamp / 1000) * 1000),
      side,
      volumeUsd: t.volumeUsd,
      priceUsd: derived !== null && Number.isFinite(derived) ? derived : null,
      fromAmount: t.fromTokenAmount,
      toAmount: t.toTokenAmount,
      poolAddress: t.poolAddress,
    });
  }
  out.sort((a, b) => b.blockTime - a.blockTime);
  return out.slice(0, max);
}

export type TokenWideTradesOutcome =
  | { readonly ok: true; readonly trades: TokenTradeInfo[]; readonly observedAt: UnixMs }
  | { readonly ok: false; readonly reason: string };

/** Attempts Analyst+ token-wide trades across all Solana pools via CoinGecko client. */
export async function tryLoadAllPoolsTrades(
  loader: TokenTradesLoader | undefined,
  mint: Mint,
  max = 50,
): Promise<TokenWideTradesOutcome> {
  if (loader === undefined) return { ok: false, reason: "unavailable" };
  const res = await loader(mint, "interactive").catch(() => ({
    ok: false as const,
    reason: "unreachable" as const,
    retryAt: null,
  }));
  if (!res.ok) return { ok: false, reason: res.reason };
  return {
    ok: true,
    trades: mapTokenTrades(res.value.trades, mint, max),
    observedAt: res.value.observedAt,
  };
}
