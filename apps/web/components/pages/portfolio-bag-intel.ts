/**
 * Pure portfolio bag intelligence: per-holding decision metrics (24h dollar P&L, 24h range
 * position, turnover) and exact CoinGecko `relatedCoinIds` + whole-word headline matching for
 * spot holdings and open perpetual positions. Never synthesizes missing market fields.
 */

import { toDecimalString } from "@upb/core/decimal";
import { type PerpsAccountPositionWire, parseSignedUsdE18 } from "../account/perps-account-api";
import type { NewsArticleWire } from "../markets/intelligence-types";
import type { PortfolioHolding } from "./portfolio-math";

export interface HoldingDecisionMetrics {
  readonly pnl24hUsd: number | null;
  readonly rangePct: number | null;
  readonly volToMcapPct: number | null;
}

export interface BagNewsItem {
  readonly article: NewsArticleWire;
  readonly matchedSymbols: readonly string[];
}

export interface BagNewsMatch {
  readonly bagNews: readonly BagNewsItem[];
  readonly broaderNews: readonly NewsArticleWire[];
}

const SYMBOL_EXTRA_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  SOL: ["solana", "sol"],
  WSOL: ["solana", "sol"],
  BTC: ["bitcoin", "btc"],
  CBBTC: ["bitcoin", "btc", "cbbtc"],
  WBTC: ["bitcoin", "btc", "wbtc"],
  ETH: ["ethereum", "eth", "ether"],
  WETH: ["ethereum", "eth", "ether"],
  JUP: ["jupiter", "jup"],
  JTO: ["jito", "jto"],
  RAY: ["raydium", "ray"],
  PYTH: ["pyth"],
  BONK: ["bonk"],
  WIF: ["dogwifhat", "wif"],
  PENGU: ["pudgy penguins", "pengu"],
  USDC: ["usdc", "circle"],
  USDT: ["usdt", "tether"],
};

const COINGECKO_ID_BY_PERP: Readonly<Record<string, string>> = {
  SOL: "solana",
  BTC: "bitcoin",
  ETH: "ethereum",
  JUP: "jupiter-exchange-solana",
  JTO: "jito-governance-token",
  BONK: "bonk",
  WIF: "dogwifcoin",
  PYTH: "pyth-network",
  RAY: "raydium",
  HYPE: "hyperliquid",
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function makeWordMatcher(terms: readonly string[]): RegExp | null {
  const clean = [...new Set(terms.map((t) => t.trim().toLowerCase()).filter((t) => t.length >= 2))];
  if (clean.length === 0) return null;
  return new RegExp(`\\b(${clean.map(escapeRegExp).join("|")})\\b`, "i");
}

/** Computes real decision metrics for a single held token without synthesizing missing values. */
export function holdingDecisionMetrics(holding: PortfolioHolding): HoldingDecisionMetrics {
  const { token, valueUsd } = holding;
  let pnl24hUsd: number | null = null;
  if (
    valueUsd !== null &&
    token.change24hPct !== null &&
    Number.isFinite(token.change24hPct) &&
    token.change24hPct > -99
  ) {
    const prevValue = valueUsd / (1 + token.change24hPct / 100);
    if (Number.isFinite(prevValue)) pnl24hUsd = valueUsd - prevValue;
  }

  let rangePct: number | null = null;
  if (
    token.priceUsd !== null &&
    token.low24hUsd !== null &&
    token.high24hUsd !== null &&
    token.high24hUsd > token.low24hUsd
  ) {
    const raw = ((token.priceUsd - token.low24hUsd) / (token.high24hUsd - token.low24hUsd)) * 100;
    rangePct = Math.max(0, Math.min(100, raw));
  }

  let volToMcapPct: number | null = null;
  if (
    token.volume24hUsd !== null &&
    token.marketCapUsd !== null &&
    token.marketCapUsd > 0 &&
    Number.isFinite(token.volume24hUsd / token.marketCapUsd)
  ) {
    volToMcapPct = (token.volume24hUsd / token.marketCapUsd) * 100;
  }

  return { pnl24hUsd, rangePct, volToMcapPct };
}

/** Computes percentage distance (in basis points, 100 bps = 1%) from mark price to liquidation. */
export function perpLiquidationBufferBps(pos: PerpsAccountPositionWire): bigint | null {
  const mark = parseSignedUsdE18(pos.markPriceUsd);
  const liq = parseSignedUsdE18(pos.liquidationPriceUsd);
  if (mark === null || liq === null || mark <= 0n || liq <= 0n) return null;
  const diff = mark >= liq ? mark - liq : liq - mark;
  return (diff * 10_000n) / mark;
}

/** Formats a liquidation buffer in bps as a crisp percentage string (e.g. `15.0%`). */
export function formatBufferBpsPct(bps: bigint): string {
  const roundedTenths = (bps + 5n) / 10n;
  return `${toDecimalString(roundedTenths, 1)}%`;
}

interface BagTokenMatcher {
  readonly symbol: string;
  readonly cgId: string | null;
  readonly regex: RegExp | null;
}

function buildBagMatchers(
  holdings: readonly PortfolioHolding[],
  perpsPositions: readonly PerpsAccountPositionWire[],
): readonly BagTokenMatcher[] {
  const bySymbol = new Map<string, { cgId: string | null; terms: Set<string> }>();
  for (const h of holdings) {
    const sym = h.token.symbol.toUpperCase();
    const entry = bySymbol.get(sym) ?? { cgId: h.token.coingeckoId, terms: new Set<string>() };
    if (entry.cgId === null && h.token.coingeckoId !== null) entry.cgId = h.token.coingeckoId;
    entry.terms.add(h.token.symbol);
    if (h.token.name.length >= 3) entry.terms.add(h.token.name);
    for (const extra of SYMBOL_EXTRA_KEYWORDS[sym] ?? []) entry.terms.add(extra);
    bySymbol.set(sym, entry);
  }
  for (const p of perpsPositions) {
    const sym = p.symbol.trim().toUpperCase();
    const entry = bySymbol.get(sym) ?? {
      cgId: COINGECKO_ID_BY_PERP[sym] ?? null,
      terms: new Set<string>(),
    };
    entry.terms.add(sym);
    for (const extra of SYMBOL_EXTRA_KEYWORDS[sym] ?? []) entry.terms.add(extra);
    bySymbol.set(sym, entry);
  }
  return [...bySymbol.entries()].map(([symbol, info]) => ({
    symbol,
    cgId: info.cgId,
    regex: makeWordMatcher([...info.terms]),
  }));
}

/** Filters live headlines strictly to tokens held in spot or open perpetual positions. */
export function matchBagNews(
  holdings: readonly PortfolioHolding[],
  perpsPositions: readonly PerpsAccountPositionWire[],
  news: readonly NewsArticleWire[],
  limit = 6,
): BagNewsMatch {
  const matchers = buildBagMatchers(holdings, perpsPositions);
  const bagNews: BagNewsItem[] = [];
  const broaderNews: NewsArticleWire[] = [];

  for (const article of news) {
    const ids = new Set(article.relatedCoinIds.map((id) => id.toLowerCase()));
    const matchedSymbols: string[] = [];
    for (const m of matchers) {
      const idMatch = m.cgId !== null && ids.has(m.cgId.toLowerCase());
      const titleMatch = Boolean(m.regex?.test(article.title));
      if (idMatch || titleMatch) matchedSymbols.push(m.symbol);
    }
    if (matchedSymbols.length > 0) {
      bagNews.push({ article, matchedSymbols });
    } else if (broaderNews.length < limit) {
      broaderNews.push(article);
    }
  }

  return {
    bagNews: bagNews.slice(0, limit),
    broaderNews,
  };
}

/** Returns up to `limit` live headlines specifically matching one held token. */
export function newsForHolding(
  holding: PortfolioHolding,
  news: readonly NewsArticleWire[],
  limit = 2,
): readonly NewsArticleWire[] {
  return matchBagNews([holding], [], news, limit).bagNews.map((item) => item.article);
}

/** Compact relative age formatter for portfolio news rows (e.g. `14m`, `3h`, `2d`). */
export function formatNewsAge(postedAt: number | null, nowMs: number): string | null {
  if (postedAt === null || !Number.isFinite(postedAt) || nowMs <= 0) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - postedAt) / 1_000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function formatSignedUsdDelta(v: number | null): string | null {
  if (v === null || !Number.isFinite(v)) return null;
  const sign = v >= 0 ? "+" : "−";
  return `${sign}$${Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export async function fetchPortfolioNews(
  fetchFn: typeof fetch,
  signal: AbortSignal,
): Promise<readonly NewsArticleWire[] | null> {
  try {
    const res = await fetchFn("/api/v1/market/intelligence", {
      headers: { accept: "application/json" },
      signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { news?: readonly NewsArticleWire[] } | null;
    return body !== null && Array.isArray(body.news) ? body.news : null;
  } catch {
    return null;
  }
}
