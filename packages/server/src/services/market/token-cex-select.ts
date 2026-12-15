/**
 * Pure major-CEX filtering and summary aggregation for `token-cex.ts`.
 * Matches Binance, Coinbase, Bybit, OKX, and Kraken spot tickers (preferring USD-quoted pairs,
 * skipping stale/anomalous rows, and ignoring deprecated `trust_score`).
 */
import type { CoinTickerEntry } from "@upb/coingecko/endpoints/tickers";
import type { UnixMs } from "@upb/core/model/amount";

const USD_QUOTES = new Set(["USD", "USDT", "USDC", "FDUSD", "PYUSD"]);

export type MajorCexId = "binance" | "coinbase" | "bybit" | "okx" | "kraken";

export interface CexVenueDepth {
  readonly exchangeId: MajorCexId;
  readonly exchangeName: string;
  readonly exchangeLogo: string | null;
  readonly pair: string;
  readonly lastUsd: number | null;
  readonly bidAskSpreadPct: number | null;
  readonly bidAskSpreadBps: number | null;
  readonly costToMoveUpUsd: number | null;
  readonly costToMoveDownUsd: number | null;
  readonly volumeUsd: number | null;
  readonly tradeUrl: string | null;
  readonly lastTradedAt: UnixMs | null;
}

export interface CexDepthSummary {
  readonly venueCount: number;
  readonly bestSpreadPct: number | null;
  readonly bestSpreadVenue: string | null;
  readonly totalDepthUpUsd: number | null;
  readonly totalDepthDownUsd: number | null;
  readonly totalVolumeUsd: number | null;
}

export interface TokenCexDepthResponse {
  readonly key: string;
  readonly mint: string | null;
  readonly coinId: string | null;
  readonly venues: readonly CexVenueDepth[];
  readonly summary: CexDepthSummary;
  readonly source: "coingecko" | null;
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
}

const MAJOR_EXCHANGE_BY_ID: Readonly<Record<string, { id: MajorCexId; label: string }>> = {
  binance: { id: "binance", label: "Binance" },
  gdax: { id: "coinbase", label: "Coinbase" },
  coinbase: { id: "coinbase", label: "Coinbase" },
  coinbase_exchange: { id: "coinbase", label: "Coinbase" },
  bybit_spot: { id: "bybit", label: "Bybit" },
  bybit: { id: "bybit", label: "Bybit" },
  okex: { id: "okx", label: "OKX" },
  okx: { id: "okx", label: "OKX" },
  kraken: { id: "kraken", label: "Kraken" },
};

const MAJOR_EXCHANGE_BY_NAME: Readonly<Record<string, { id: MajorCexId; label: string }>> = {
  binance: { id: "binance", label: "Binance" },
  coinbase: { id: "coinbase", label: "Coinbase" },
  "coinbase exchange": { id: "coinbase", label: "Coinbase" },
  bybit: { id: "bybit", label: "Bybit" },
  okx: { id: "okx", label: "OKX" },
  okex: { id: "okx", label: "OKX" },
  kraken: { id: "kraken", label: "Kraken" },
};

export function matchMajorCex(
  entry: Pick<CoinTickerEntry, "exchangeId" | "exchangeName">,
): { id: MajorCexId; label: string } | null {
  const idKey = entry.exchangeId?.trim().toLowerCase();
  if (idKey !== undefined && idKey.length > 0) {
    return MAJOR_EXCHANGE_BY_ID[idKey] ?? null;
  }
  const nameKey = entry.exchangeName.trim().toLowerCase();
  return MAJOR_EXCHANGE_BY_NAME[nameKey] ?? null;
}

export function emptyCexSummary(): CexDepthSummary {
  return {
    venueCount: 0,
    bestSpreadPct: null,
    bestSpreadVenue: null,
    totalDepthUpUsd: null,
    totalDepthDownUsd: null,
    totalVolumeUsd: null,
  };
}

function tickerRank(entry: CoinTickerEntry): { usdQuote: number; vol: number; depth: number } {
  const usdQuote = USD_QUOTES.has(entry.target.trim().toUpperCase()) ? 1 : 0;
  const vol = entry.volumeUsd !== null && Number.isFinite(entry.volumeUsd) ? entry.volumeUsd : -1;
  const depth = (entry.costToMoveUpUsd ?? 0) + (entry.costToMoveDownUsd ?? 0);
  return { usdQuote, vol, depth };
}

function isBetterCandidate(next: CoinTickerEntry, current: CoinTickerEntry): boolean {
  const a = tickerRank(next);
  const b = tickerRank(current);
  if (a.usdQuote !== b.usdQuote) return a.usdQuote > b.usdQuote;
  if (a.vol !== b.vol) return a.vol > b.vol;
  return a.depth > b.depth;
}

/** Filters CoinGecko tickers to top non-stale, non-anomalous spot markets across major CEXes. */
export function selectMajorCexVenues(tickers: readonly CoinTickerEntry[]): {
  readonly venues: readonly CexVenueDepth[];
  readonly summary: CexDepthSummary;
} {
  const bestByCex = new Map<
    MajorCexId,
    { readonly label: string; readonly entry: CoinTickerEntry }
  >();

  for (const entry of tickers) {
    if (entry.isAnomaly || entry.isStale) continue;
    const matched = matchMajorCex(entry);
    if (matched === null) continue;
    const prev = bestByCex.get(matched.id);
    if (prev === undefined || isBetterCandidate(entry, prev.entry)) {
      bestByCex.set(matched.id, { label: matched.label, entry });
    }
  }

  const venues: CexVenueDepth[] = [];
  for (const [exchangeId, { label, entry }] of bestByCex.entries()) {
    const spreadPct =
      entry.bidAskSpreadPct !== null && Number.isFinite(entry.bidAskSpreadPct)
        ? entry.bidAskSpreadPct
        : null;
    venues.push({
      exchangeId,
      exchangeName: label,
      exchangeLogo: entry.exchangeLogo,
      pair: entry.pair,
      lastUsd: entry.lastUsd,
      bidAskSpreadPct: spreadPct,
      bidAskSpreadBps: spreadPct !== null ? Math.round(spreadPct * 1_000) / 10 : null,
      costToMoveUpUsd: entry.costToMoveUpUsd,
      costToMoveDownUsd: entry.costToMoveDownUsd,
      volumeUsd: entry.volumeUsd,
      tradeUrl: entry.tradeUrl,
      lastTradedAt: entry.lastTradedAt,
    });
  }

  venues.sort((a, b) => {
    const volDiff = (b.volumeUsd ?? -1) - (a.volumeUsd ?? -1);
    if (volDiff !== 0) return volDiff;
    return (b.costToMoveUpUsd ?? -1) - (a.costToMoveUpUsd ?? -1);
  });

  let bestSpreadPct: number | null = null;
  let bestSpreadVenue: string | null = null;
  let upSum = 0;
  let upCount = 0;
  let downSum = 0;
  let downCount = 0;
  let volSum = 0;
  let volCount = 0;

  for (const v of venues) {
    if (
      v.bidAskSpreadPct !== null &&
      (bestSpreadPct === null || v.bidAskSpreadPct < bestSpreadPct)
    ) {
      bestSpreadPct = v.bidAskSpreadPct;
      bestSpreadVenue = v.exchangeName;
    }
    if (v.costToMoveUpUsd !== null && Number.isFinite(v.costToMoveUpUsd)) {
      upSum += v.costToMoveUpUsd;
      upCount += 1;
    }
    if (v.costToMoveDownUsd !== null && Number.isFinite(v.costToMoveDownUsd)) {
      downSum += v.costToMoveDownUsd;
      downCount += 1;
    }
    if (v.volumeUsd !== null && Number.isFinite(v.volumeUsd)) {
      volSum += v.volumeUsd;
      volCount += 1;
    }
  }

  return {
    venues,
    summary: {
      venueCount: venues.length,
      bestSpreadPct,
      bestSpreadVenue,
      totalDepthUpUsd: upCount > 0 ? upSum : null,
      totalDepthDownUsd: downCount > 0 ? downSum : null,
      totalVolumeUsd: volCount > 0 ? volSum : null,
    },
  };
}
