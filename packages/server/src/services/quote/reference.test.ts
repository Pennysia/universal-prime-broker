import { SOL_MINT } from "@upb/core/fees";
import {
  type Mint,
  type Price,
  type PriceE18,
  raw,
  type TokenAmount,
  type TokenInfo,
  unixMs,
} from "@upb/core/model/amount";
import { MAX_AGE_MS, type Observed } from "@upb/core/model/observed";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { decimalsOf, loadReference, referenceMints, usdLookup, vsMarket } from "./reference";

const NOW = unixMs(Date.UTC(2026, 11, 10, 12));
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Mint;
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB" as Mint;
const token = (mint: Mint) => reviewedToken(mint) as TokenInfo;
const SOL_USDC = { sell: token(SOL_MINT), buy: token(USDC) };
const ONE_SOL: TokenAmount = { mint: SOL_MINT, raw: raw(1_000_000_000n) };

/** A CoinGecko USD price, `usd` dollars per whole token, observed `ageMs` ago (null: unknown). */
function usd(mint: Mint, dollars: bigint, ageMs: number | null): Observed<Price> {
  return {
    value: { value: (dollars * 10n ** 18n) as PriceE18, base: mint, quote: "usd" },
    source: { id: ageMs === null ? "geckoterminal" : "coingecko", endpoint: "simple token price" },
    observedAt: ageMs === null ? null : unixMs(NOW - ageMs),
    fetchedAt: NOW,
  };
}

function gecko(prices: Record<string, Observed<Price> | null>) {
  const asked: Mint[][] = [];
  return {
    asked,
    coingecko: {
      shopPrices: async (mints: readonly Mint[]) => {
        asked.push([...mints]);
        return new Map(mints.map((m) => [m, prices[m] ?? null]));
      },
    },
  };
}

async function reference(prices: Record<string, Observed<Price> | null>) {
  const { coingecko } = gecko(prices);
  return loadReference(
    { coingecko, log: captureLog() },
    ONE_SOL,
    SOL_USDC,
    new AbortController().signal,
  );
}

const out = (rawOut: bigint): TokenAmount => ({ mint: USDC, raw: raw(rawOut) });

describe("referenceMints", () => {
  it("prices SOL too only when neither leg is SOL", () => {
    expect(referenceMints(SOL_USDC)).toEqual([SOL_MINT, USDC]);
    expect(referenceMints({ sell: token(USDC), buy: token(USDT) })).toEqual([USDC, USDT, SOL_MINT]);
  });
});

describe("loadReference and vsMarket", () => {
  it("joins fresh prices: market out, gross cost, gate known", async () => {
    const { reference: ref } = await reference({
      [SOL_MINT]: usd(SOL_MINT, 150n, 10_000),
      [USDC]: usd(USDC, 1n, 10_000),
    });
    expect(ref.marketOut).toBe(150_000_000n);
    // 149.25 USDC out of a 150 USDC market: 50 bps worse.
    expect(vsMarket(out(149_250_000n), ref, NOW)).toEqual({
      costCentiBps: 5_000n,
      reason: null,
      gateKnown: true,
    });
    // Better than market is negative.
    expect(vsMarket(out(150_150_000n), ref, NOW).costCentiBps).toBe(-1_000n);
  });

  it("a stale price (older than the display age) gives null with a reason", async () => {
    const { reference: ref } = await reference({
      [SOL_MINT]: usd(SOL_MINT, 150n, MAX_AGE_MS.shopDisplay + 1),
      [USDC]: usd(USDC, 1n, 0),
    });
    expect(vsMarket(out(149_250_000n), ref, NOW)).toEqual({
      costCentiBps: null,
      reason: "stale_reference",
      gateKnown: false,
    });
  });

  it("between the gate age and the display age the cost shows but the gate is off", async () => {
    const { reference: ref } = await reference({
      [SOL_MINT]: usd(SOL_MINT, 150n, MAX_AGE_MS.shopGate + 1),
      [USDC]: usd(USDC, 1n, 0),
    });
    expect(vsMarket(out(149_250_000n), ref, NOW)).toEqual({
      costCentiBps: 5_000n,
      reason: null,
      gateKnown: false,
    });
  });

  it("an unknown age shows the cost, says so, and never opens the gate", async () => {
    const { reference: ref } = await reference({
      [SOL_MINT]: usd(SOL_MINT, 150n, 0),
      [USDC]: usd(USDC, 1n, null),
    });
    expect(vsMarket(out(149_250_000n), ref, NOW)).toEqual({
      costCentiBps: 5_000n,
      reason: "age_unknown",
      gateKnown: false,
    });
  });

  it("a missing price is no reference, never zero", async () => {
    const { reference: ref } = await reference({ [SOL_MINT]: usd(SOL_MINT, 150n, 0) });
    expect(ref).toEqual({ sell: expect.anything(), buy: null, marketOut: null });
    expect(vsMarket(out(1n), ref, NOW)).toEqual({
      costCentiBps: null,
      reason: "no_reference",
      gateKnown: false,
    });
  });

  it("drops a price in the wrong unit or for another mint", async () => {
    const wrong = usd(SOL_MINT, 150n, 0);
    const { reference: ref, usd: prices } = await reference({
      [SOL_MINT]: { ...wrong, value: { ...wrong.value, quote: USDC } },
      [USDC]: usd(USDT, 1n, 0),
    });
    expect([ref.sell, ref.buy, ref.marketOut]).toEqual([null, null, null]);
    expect([...prices.values()]).toEqual([null, null]);
  });

  it("gives up with nulls when CoinGecko fails or the request is aborted", async () => {
    const log = captureLog();
    const failing = { shopPrices: async () => Promise.reject(new Error("budget")) };
    const failed = await loadReference(
      { coingecko: failing, log },
      ONE_SOL,
      SOL_USDC,
      new AbortController().signal,
    );
    expect(failed.reference.marketOut).toBeNull();
    expect(log.events("warn")).toEqual(["quote.reference_failed"]);

    const hung = { shopPrices: () => new Promise<never>(() => undefined) };
    const controller = new AbortController();
    const pending = loadReference({ coingecko: hung, log }, ONE_SOL, SOL_USDC, controller.signal);
    controller.abort();
    expect((await pending).reference).toEqual({ sell: null, buy: null, marketOut: null });
  });
});

describe("usdLookup and decimalsOf", () => {
  it("looks up USD prices only, and decimals for the pair and SOL", () => {
    const sol = usd(SOL_MINT, 150n, 0);
    const lookup = usdLookup(new Map([[SOL_MINT, sol]]));
    expect(lookup(SOL_MINT, "usd")).toBe(sol);
    expect(lookup(SOL_MINT, USDC)).toBeNull();
    expect(lookup(USDC, "usd")).toBeNull();
    const decimals = decimalsOf({ sell: token(USDC), buy: token(USDT) });
    expect([decimals(USDC), decimals(USDT), decimals(SOL_MINT)]).toEqual([6, 6, 9]);
    expect(decimals("11111111111111111111111111111111" as Mint)).toBeNull();
  });
});
