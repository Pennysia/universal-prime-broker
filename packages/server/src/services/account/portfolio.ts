/**
 * Portfolio valuation: reads native SOL + reviewed token ATAs in one getMultipleAccounts RPC
 * call, pairs each non-zero holding with live market prices (failing closed to `null` with a
 * reason whenever a price is missing or older than `maxPriceAgeMs`), and attaches recent orders.
 */
import {
  lamports,
  type Mint,
  type Raw,
  raw,
  type TokenInfo,
  type UnixMs,
  type Wallet,
} from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { OrderView } from "@upb/core/model/order";
import { SOL_DECIMALS, WSOL_MINT } from "@upb/solana/constants";
import { deriveAta, tokenProgramOf } from "@upb/solana/tx/ata";
import type { Address, Rpc } from "@upb/solana/types";

const TOKEN_AMOUNT_OFFSET = 64;
const MIN_TOKEN_ACCOUNT_BYTES = 72;
const RECENT_PORTFOLIO_ORDERS = 20;

export interface MarketPriceQuote {
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly observedAt: UnixMs | null;
  readonly source: string | null;
}

export interface PortfolioHolding {
  readonly mint: Mint;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  readonly native: boolean;
  readonly raw: Raw;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly priceSource: string | null;
  readonly priceObservedAt: UnixMs | null;
  readonly priceAgeMs: number | null;
  readonly priceReason: "no_price" | "age_unknown" | "stale_price" | null;
  readonly valueUsd: number | null;
}

export interface PortfolioView {
  readonly wallet: Wallet;
  readonly totalUsd: number | null;
  readonly holdings: readonly PortfolioHolding[];
  readonly unpricedCount: number;
  readonly recentOrders: readonly OrderView[];
  readonly fetchedAt: UnixMs;
}

function readU64Le(data: Uint8Array, offset: number): bigint {
  return new DataView(data.buffer, data.byteOffset + offset, 8).getBigUint64(0, true);
}

function displayUnits(amount: bigint, decimals: number): number {
  const base = 10n ** BigInt(decimals);
  return Number(amount / base) + Number(amount % base) / Number(base);
}

function priceHolding(
  rawAmount: Raw,
  decimals: number,
  quote: MarketPriceQuote | undefined,
  now: UnixMs,
  maxAgeMs: number,
): Pick<
  PortfolioHolding,
  | "priceUsd"
  | "change24hPct"
  | "priceSource"
  | "priceObservedAt"
  | "priceAgeMs"
  | "priceReason"
  | "valueUsd"
> {
  if (
    quote === undefined ||
    quote.priceUsd === null ||
    !Number.isFinite(quote.priceUsd) ||
    quote.priceUsd < 0
  ) {
    return {
      priceUsd: null,
      change24hPct: null,
      priceSource: quote?.source ?? null,
      priceObservedAt: quote?.observedAt ?? null,
      priceAgeMs: null,
      priceReason: "no_price",
      valueUsd: null,
    };
  }
  if (quote.observedAt === null) {
    return {
      priceUsd: null,
      change24hPct: null,
      priceSource: quote.source,
      priceObservedAt: null,
      priceAgeMs: null,
      priceReason: "age_unknown",
      valueUsd: null,
    };
  }
  const ageMs = Math.max(0, now - quote.observedAt);
  if (ageMs > maxAgeMs) {
    return {
      priceUsd: null,
      change24hPct: null,
      priceSource: quote.source,
      priceObservedAt: quote.observedAt,
      priceAgeMs: ageMs,
      priceReason: "stale_price",
      valueUsd: null,
    };
  }
  return {
    priceUsd: quote.priceUsd,
    change24hPct: quote.change24hPct,
    priceSource: quote.source,
    priceObservedAt: quote.observedAt,
    priceAgeMs: ageMs,
    priceReason: null,
    valueUsd: displayUnits(rawAmount, decimals) * quote.priceUsd,
  };
}

export async function buildPortfolioView(input: {
  owner: Wallet;
  rpc: Pick<Rpc, "getMultipleAccounts">;
  tokens: readonly TokenInfo[];
  getMarketPrices: (
    mints: readonly Mint[],
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<Mint, MarketPriceQuote>>;
  getWalletOrders: (wallet: Wallet) => readonly OrderView[];
  now: UnixMs;
  maxPriceAgeMs: number;
  signal: AbortSignal;
}): Promise<PortfolioView> {
  const { owner, rpc, tokens, now, maxPriceAgeMs, signal } = input;
  const ownerAddr = owner as string as Address;
  const nonNative = tokens.filter((t) => t.mint !== WSOL_MINT);
  const programs = nonNative.map((t) => tokenProgramOf(t.program));
  const atas = await Promise.all(
    nonNative.map((t, i) => deriveAta(ownerAddr, t.mint, programs[i] as Address)),
  );
  const accounts = await rpc.getMultipleAccounts([ownerAddr, ...atas]);
  if (accounts.length !== 1 + nonNative.length) {
    throw new ApiError("upstream_unavailable", "RPC returned unexpected account count");
  }

  const rawHoldings: {
    mint: Mint;
    symbol: string;
    name: string;
    decimals: number;
    native: boolean;
    amount: Raw;
  }[] = [];
  const solLamports = accounts[0]?.lamports ?? lamports(0n);
  if (solLamports > 0n) {
    rawHoldings.push({
      mint: WSOL_MINT,
      symbol: "SOL",
      name: "Solana",
      decimals: SOL_DECIMALS,
      native: true,
      amount: raw(solLamports),
    });
  }
  for (let i = 0; i < nonNative.length; i++) {
    const token = nonNative[i] as TokenInfo;
    const acc = accounts[i + 1];
    if (acc == null || acc.owner !== programs[i] || acc.data.length < MIN_TOKEN_ACCOUNT_BYTES) {
      continue;
    }
    const amount = readU64Le(acc.data, TOKEN_AMOUNT_OFFSET);
    if (amount > 0n) {
      rawHoldings.push({
        mint: token.mint,
        symbol: token.symbol,
        name: token.name,
        decimals: token.decimals,
        native: false,
        amount: raw(amount),
      });
    }
  }

  const prices =
    rawHoldings.length === 0
      ? new Map<Mint, MarketPriceQuote>()
      : await input.getMarketPrices(
          rawHoldings.map((h) => h.mint),
          signal,
        );
  const holdings: PortfolioHolding[] = rawHoldings.map((h) => ({
    mint: h.mint,
    symbol: h.symbol,
    name: h.name,
    decimals: h.decimals,
    native: h.native,
    raw: h.amount,
    ...priceHolding(h.amount, h.decimals, prices.get(h.mint), now, maxPriceAgeMs),
  }));
  holdings.sort((a, b) =>
    a.valueUsd !== null && b.valueUsd !== null
      ? b.valueUsd - a.valueUsd
      : a.valueUsd !== null
        ? -1
        : b.valueUsd !== null
          ? 1
          : a.symbol.localeCompare(b.symbol),
  );
  const priced = holdings.filter((h) => h.valueUsd !== null);
  const totalUsd =
    holdings.length === 0
      ? 0
      : priced.length === 0
        ? null
        : priced.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0);
  return {
    wallet: owner,
    totalUsd,
    holdings,
    unpricedCount: holdings.length - priced.length,
    recentOrders: input.getWalletOrders(owner).slice(0, RECENT_PORTFOLIO_ORDERS),
    fetchedAt: now,
  };
}
