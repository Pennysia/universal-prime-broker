/**
 * Test-only receipt fixtures (imported only from *.test.ts): a USDC→JUP pair, whose SOL fees
 * need SOL in USD, a made-up reference for it, and a CoinGecko fake that records what it was
 * asked. Every price here is made up for the test.
 */
import type {
  Candle,
  CandleQuery,
  CandleSeries,
  CgResult,
  PriceFillInput,
  PriceFillResult,
} from "@upb/coingecko/types";
import { centiBps, type Mint, mint, type Price, priceE18, unixMs } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { FillReference } from "@upb/core/model/report";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import type { Leg } from "@upb/solana/tx/compose";
import { SOL, USDC } from "./testing";

export const E18 = 10n ** 18n;
export const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
export const JUP_LEG: Leg = { mint: JUP, program: TOKEN_PROGRAM };
export const USDC_PER_SOL = 150n;
const MINUTE = 60_000;

export function observedAt(
  base: Mint,
  quote: Mint | "usd",
  value: bigint,
  at: number,
): Observed<Price> {
  return {
    value: { value: priceE18(value), base, quote },
    source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
    observedAt: unixMs(at),
    fetchedAt: unixMs(at + 5 * MINUTE),
  };
}

/** A USDC→JUP reference (2 JUP per USDC, JUP at $0.50), 80 s old. */
export function usdcJupReference(blockTime: number): FillReference {
  const at = blockTime - 80_000;
  return {
    price: observedAt(USDC, JUP, 2n * E18, at),
    ageUpperS: 80,
    bandCentiBps: centiBps(1_000n),
    evidence: {
      method: "pair_1m",
      pools: ["11111111111111111111111111111112"],
      tokenParam: [USDC],
      timeframe: "minute",
      lastCandleStart: unixMs(at),
      window: { from: unixMs(blockTime - 260_000), to: unixMs(blockTime) },
      distinctPrices: 3,
      steppedBackFrom: null,
    },
    buyUsd: observedAt(JUP, "usd", E18 / 2n, at),
  };
}

/** Minute USD candles of SOL for `query`: the two that closed before `blockTime`. */
export function solUsdSeries(
  query: CandleQuery,
  blockTime: number,
  fetchedAt: number,
): CandleSeries {
  const lastStart = Math.floor(blockTime / MINUTE) * MINUTE - MINUTE;
  const candle = (start: number, usd: bigint): Candle => ({
    start: unixMs(start),
    open: priceE18(usd * E18),
    high: priceE18(usd * E18),
    low: priceE18(usd * E18),
    close: priceE18(usd * E18),
  });
  return {
    query,
    base: SOL,
    quote: "usd",
    candles: [candle(lastStart - MINUTE, 149n), candle(lastStart, USDC_PER_SOL)],
    fetchedAt: unixMs(fetchedAt),
  };
}

export interface FakeReceiptCoinGecko {
  asked: PriceFillInput[];
  candleQueries: CandleQuery[];
  priceFill(input: PriceFillInput): Promise<PriceFillResult>;
  candles(query: CandleQuery): Promise<CgResult<CandleSeries>>;
}

/** priceFill and candles answered by the test, every question recorded. */
export function receiptCoinGecko(
  priceFill: (input: PriceFillInput) => PriceFillResult,
  candles: (query: CandleQuery) => CgResult<CandleSeries> = () => ({
    ok: false,
    reason: "not_found",
    retryAt: null,
  }),
): FakeReceiptCoinGecko {
  const asked: PriceFillInput[] = [];
  const candleQueries: CandleQuery[] = [];
  return {
    asked,
    candleQueries,
    async priceFill(input) {
      asked.push(input);
      return priceFill(input);
    },
    async candles(query) {
      candleQueries.push(query);
      return candles(query);
    },
  };
}

/** A priced answer with `reference`. */
export function pricedWith(reference: FillReference): PriceFillResult {
  return { reference, unpricedReason: null, ownTradeInWindow: false };
}
