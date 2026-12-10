/**
 * The prior-trade reference (design 4.4 step 3, C4): for a pool too quiet for candles, the last
 * trade in a pool holding both mints from an EARLIER SLOT than the fill (a same-slot sandwich
 * leg is never the reference), never one of the wallet's own (sent by it, or a swap discovery
 * found), never one GeckoTerminal flags anomalous. If the wallet's own swap on one of the
 * fill's mints lies in the window, the reference steps back to a trade before it (within the
 * 10-minute maximum age), else the row is flagged and the band window reaches back past the
 * own swap so it includes that swap's move. The answer is `pending` until the trades
 * are final (INDEX_LAG_MS after the fill), and `no_candle` when the series does not reach back
 * past the fill (keyless and Demo see only the last 300 trades). The band is half the range of
 * the eligible trade prices in the window, floored at 50 bps; fewer than 2 distinct prices
 * widens the window once, then the band is null (thin_pool).
 */
import { type CentiBps, E18, priceE18, type UnixMs, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS, MAX_AGE_MS } from "@upb/core/model/observed";
import { BAND_FLOOR_CENTI_BPS, BAND_WIDEN_FACTOR, bandFromWindow } from "@upb/core/report-math";
import { MIN_PRICE_E18 } from "../decimal";
import type { PoolTrade, TradeSeries } from "../endpoints/trades";
import type { FillToPrice, PriceFillInput } from "../types";

/** 50 bps: the band's floor for the prior-trade method (core, ADR 0003). */
export const TRADE_BAND_FLOOR = BAND_FLOOR_CENTI_BPS.prior_trade;
/** The band looks at trades this far back; widened once ×3 it spans the 10-minute max age. */
export const TRADE_BAND_WINDOW_MS = 200_000;
export const TRADE_WIDEN_FACTOR = BAND_WIDEN_FACTOR;

/** A fill may carry its slot (the report's fills do); without it, earlier seconds only. */
export type FillWithSlot = FillToPrice & { slot?: bigint };

export function slotOf(fill: FillToPrice): bigint | null {
  const slot = (fill as FillWithSlot).slot;
  return typeof slot === "bigint" ? slot : null;
}

export type TradePick =
  | {
      ok: true;
      trade: PoolTrade;
      /** Buy per sell, ×1e18. */
      price: bigint;
      /** blockTime − trade time + 1 s (both stamps are whole seconds), in seconds. */
      ageUpperS: number;
      bandCentiBps: CentiBps | null;
      distinctPrices: number;
      window: { from: UnixMs; to: UnixMs };
      steppedBackFrom: string | null;
      ownTradeInWindow: boolean;
    }
  | { ok: false; reason: "pending" | "no_candle" | "stale" };

/** Buy per sell of one trade between the fill's two mints, or null. */
export function tradePrice(trade: PoolTrade, sell: string, buy: string): bigint | null {
  let sold: bigint;
  let bought: bigint;
  if (trade.fromMint === sell && trade.toMint === buy) {
    sold = trade.fromAmount;
    bought = trade.toAmount;
  } else if (trade.fromMint === buy && trade.toMint === sell) {
    sold = trade.toAmount;
    bought = trade.fromAmount;
  } else {
    return null;
  }
  if (sold <= 0n || bought <= 0n) return null;
  const price = (bought * E18) / sold;
  return price < MIN_PRICE_E18 ? null : price;
}

/** The band over trade prices, from core's one band formula (a trade is high = low). */
export function tradeBand(prices: readonly bigint[], reference: bigint): CentiBps | null {
  const points = prices.map((p) => ({ high: priceE18(p), low: priceE18(p) }));
  return bandFromWindow(points, priceE18(reference), "prior_trade").bandCentiBps;
}

export function selectPriorTrade(series: TradeSeries, input: PriceFillInput): TradePick {
  const { fill, ownSwaps } = input;
  if (series.fetchedAt - fill.blockTime < INDEX_LAG_MS) return { ok: false, reason: "pending" };
  // A range with more pages may be missing the trade we need: use none of it.
  if (series.truncated) return { ok: false, reason: "no_candle" };
  const slot = slotOf(fill);
  // Earlier slot when the fill's slot is known; in any case not after the fill's second.
  const before = (t: PoolTrade) =>
    t.at <= fill.blockTime && (slot === null ? t.at < fill.blockTime : t.slot < slot);
  // The series is newest-N: it reaches the fill only if its oldest trade is before it.
  const oldest = series.trades[0];
  if (oldest === undefined || !before(oldest)) return { ok: false, reason: "no_candle" };

  const mints = [fill.sell.mint, fill.buy.mint];
  const own = ownSwaps.filter(
    (s) => s.signature !== fill.signature && s.mints.some((m) => mints.includes(m)),
  );
  // Any transaction of the wallet's is its own, whichever mints it touched.
  const ownHashes = new Set([fill.signature, ...ownSwaps.map((s) => s.signature)]);
  const eligible: { trade: PoolTrade; price: bigint }[] = [];
  for (const trade of series.trades) {
    if (!before(trade) || trade.anomalous) continue;
    if (trade.sender === fill.wallet || ownHashes.has(trade.txHash)) continue;
    const price = tradePrice(trade, fill.sell.mint, fill.buy.mint);
    if (price !== null) eligible.push({ trade, price });
  }

  const maxAge = MAX_AGE_MS.reportTrade;
  const lastBefore = (cutoff: number) => {
    for (let i = eligible.length - 1; i >= 0; i -= 1) {
      const e = eligible[i];
      if (e !== undefined && e.trade.at < cutoff) return e;
    }
    return null;
  };
  /** `ownAt`: a flagged own swap; the window then reaches back past it to include its move. */
  const pick = (
    cutoff: number,
    chosen: { trade: PoolTrade; price: bigint },
    ownAt: number | null,
  ) => {
    const bandFor = (width: number) => {
      const from = Math.min(cutoff - width, ownAt === null ? cutoff : ownAt - TRADE_BAND_WINDOW_MS);
      const prices = eligible
        .filter((e) => e.trade.at >= from && e.trade.at <= chosen.trade.at)
        .map((e) => e.price);
      return { from, prices, band: tradeBand(prices, chosen.price) };
    };
    let band = bandFor(TRADE_BAND_WINDOW_MS);
    if (band.band === null) band = bandFor(TRADE_BAND_WINDOW_MS * TRADE_WIDEN_FACTOR);
    return {
      band: band.band,
      distinct: new Set(band.prices).size,
      window: { from: unixMs(Math.max(0, band.from)), to: unixMs(cutoff) },
    };
  };

  const last = eligible.at(-1);
  if (last === undefined) return { ok: false, reason: "no_candle" };
  if (fill.blockTime - last.trade.at > maxAge) return { ok: false, reason: "stale" };

  // C4: the wallet's own swap between the window start and the fill → step back before it.
  const windowStart = fill.blockTime - maxAge;
  const ownInWindow = own
    .filter((s) => s.blockTime >= windowStart && s.blockTime <= fill.blockTime)
    .sort((a, b) => a.blockTime - b.blockTime)[0];
  let chosen = last;
  let cutoff: number = fill.blockTime;
  let steppedBackFrom: string | null = null;
  let flaggedAt: number | null = null;
  if (ownInWindow !== undefined && ownInWindow.blockTime <= last.trade.at) {
    const earlier = lastBefore(ownInWindow.blockTime);
    if (earlier !== null && fill.blockTime - earlier.trade.at <= maxAge) {
      chosen = earlier;
      cutoff = ownInWindow.blockTime;
      steppedBackFrom = ownInWindow.signature;
    } else {
      // Step 5: no reference before the own swap → flag the row, and widen the band window
      // back past the swap so the band includes its move.
      flaggedAt = ownInWindow.blockTime;
    }
  }
  const { band, distinct, window } = pick(cutoff, chosen, flaggedAt);
  return {
    ok: true,
    trade: chosen.trade,
    price: chosen.price,
    ageUpperS: Math.ceil((fill.blockTime - chosen.trade.at) / 1000) + 1,
    bandCentiBps: band,
    distinctPrices: distinct,
    window,
    steppedBackFrom,
    ownTradeInWindow: flaggedAt !== null,
  };
}
