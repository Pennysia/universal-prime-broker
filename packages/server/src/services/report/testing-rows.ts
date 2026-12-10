/**
 * Test-only builders for rows (imported only from *.test.ts): a screened swap with one base
 * fee, and constructed observations and references. Every value is made up for the test.
 */
import {
  centiBps,
  type Mint,
  type Price,
  priceE18,
  raw,
  type UnixMs,
  unixMs,
} from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { FillReference } from "@upb/core/model/report";
import type { ReportSwap } from "./discover";
import type { ScreenedSwap } from "./screen";
import { addressOf, SOL, signatureOf, USDC, VENUE, WALLET } from "./testing";

export const E18 = 10n ** 18n;
export const AT = unixMs(Date.UTC(2026, 11, 10, 12, 0, 20));

export function observedPrice(
  base: Mint,
  quote: Mint | "usd",
  value: bigint,
  at: number,
): Observed<Price> {
  return {
    value: { value: priceE18(value), base, quote },
    source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
    observedAt: unixMs(at),
    fetchedAt: unixMs(at + 3_600_000),
  };
}

const decimalsOf = (m: Mint) => (m === SOL ? 9 : m === USDC ? 6 : 5);

export function screenedSwap(
  n: number,
  sell: Mint,
  sellRaw: bigint,
  buy: Mint,
  buyRaw: bigint,
  at: UnixMs = AT,
): ScreenedSwap {
  const legOf = (m: Mint, amount: bigint) => ({
    mint: m,
    raw: raw(amount),
    decimals: decimalsOf(m),
    program: "spl-token" as const,
    symbol: m === SOL ? "SOL" : m === USDC ? "USDC" : null,
  });
  const found: ReportSwap = {
    swap: {
      signature: signatureOf(n),
      slot: 300_000_000n + BigInt(n),
      blockTime: at,
      wallet: WALLET as ReportSwap["swap"]["wallet"],
      sell: { mint: sell, raw: raw(sellRaw), decimals: null },
      buy: { mint: buy, raw: raw(buyRaw), decimals: null },
      fees: [
        {
          kind: "base",
          amount: { mint: SOL, raw: raw(5_000n) },
          basis: "exact",
          payer: "wallet",
          recoverable: false,
          to: null,
        },
      ],
      sponsored: false,
    },
    blockTime: at,
    venue: { programs: [VENUE as ReportSwap["venue"]["programs"][number]], label: "Raydium CPMM" },
    candidates: [addressOf(41)],
  };
  return { found, sell: legOf(sell, sellRaw), buy: legOf(buy, buyRaw), refused: null };
}

/** A pair_1m reference: `price` buy per sell, observed 80 s before `at`, band 10 bps. */
export function pairReference(
  sell: Mint,
  buy: Mint,
  price: bigint,
  buyUsd: bigint | null,
  at: number = AT,
): FillReference {
  return {
    price: observedPrice(sell, buy, price, at - 80_000),
    ageUpperS: 80,
    bandCentiBps: centiBps(1_000n),
    evidence: {
      method: "pair_1m",
      pools: [addressOf(41)],
      tokenParam: [sell],
      timeframe: "minute",
      lastCandleStart: unixMs(at - 80_000),
      window: { from: unixMs(at - 260_000), to: unixMs(at) },
      distinctPrices: 3,
      steppedBackFrom: null,
    },
    buyUsd: buyUsd === null ? null : observedPrice(buy, "usd", buyUsd, at - 80_000),
  };
}
