/**
 * The bought token's dollar value (decision 0003, rule 8): its own USD candle first, else the
 * sold token's divided by the reference price, else null. The derived value carries the older
 * of its two ages and a source that says it is derived, and it makes the row's costUsd and
 * feesUsd known. Constructed answers only (ADR 0004).
 */
import { baseFee, SOL_MINT } from "@upb/core/fees";
import { buildFillRow, type ParsedSwap } from "@upb/core/fill-row";
import {
  type CentiBps,
  type Mint,
  mint,
  type Price,
  priceE18,
  raw,
  type UnixMs,
  unixMs,
  wallet,
} from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { FillReference } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import type { CandleQuery, CgFailure } from "../types";
import type { Candidate } from "./candidates";
import type { LegContext } from "./legs";
import { buyUsdFor } from "./usd-value";

const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TOKEN = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const PAIR_POOL = "Ar3N3F6ZNJ8gUmvYoz2Fh8n8dWyY8NV5A5Q9B7zZ3UZQ";
const QUIET_USDC = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const USDC_POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const FILL_AT = unixMs(NOON + 20_000);
const NOW = unixMs(NOON + 60 * MIN);
const E18 = 10n ** 18n;
const E15 = 10n ** 15n;

type Answer = { closes: bigint[]; lastStart: number; fetchedAt?: number } | CgFailure;

/** A candle loader answering by "pool currency token"; anything else is not found. */
function loader(answers: Record<string, Answer>) {
  const asked: string[] = [];
  const candles = async (query: CandleQuery) => {
    const key = `${query.pool} ${query.currency} ${query.token}`;
    asked.push(key);
    const answer = answers[key];
    if (answer === undefined)
      return { ok: false as const, reason: "not_found" as const, retryAt: null };
    if (typeof answer === "string") {
      return { ok: false as const, reason: answer, retryAt: unixMs(NOW + MIN) };
    }
    const n = answer.closes.length;
    const list = answer.closes.map((close, i) => {
      const p = priceE18(close);
      return {
        start: unixMs(answer.lastStart - (n - 1 - i) * MIN),
        open: p,
        high: p,
        low: p,
        close: p,
      };
    });
    const value = {
      query,
      base: query.token,
      quote: "usd" as const,
      candles: list,
      fetchedAt: unixMs(answer.fetchedAt ?? NOW),
    };
    return { ok: true as const, value };
  };
  return { asked, candles };
}

function ctxWith(candles: ReturnType<typeof loader>["candles"]): LegContext {
  return {
    input: {
      fill: {
        signature: "fill",
        wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
        blockTime: FILL_AT,
        sell: { mint: USDC, raw: raw(100_000_000n), decimals: 6 },
        buy: { mint: TOKEN, raw: raw(4_940_000_000n), decimals: 6 },
        accountKeys: [PAIR_POOL],
      },
      ownSwaps: [],
      pinnedPools: new Map(),
    },
    candles,
    priority: "report",
    now: NOW,
  };
}

/** 50 TOKEN per USDC, from a prior trade 30 s before the fill. */
const REFERENCE: Observed<Price> = {
  value: { value: priceE18(50n * E18), base: USDC, quote: TOKEN },
  source: { id: "geckoterminal", endpoint: "GT pool trades" },
  observedAt: unixMs(FILL_AT - 30_000),
  fetchedAt: unixMs(NOW - 5_000),
};

const top = (address: string): Candidate => ({ address, origin: "top", pool: null });

const run = (candles: ReturnType<typeof loader>["candles"], sellPools: Candidate[]) =>
  buyUsdFor(ctxWith(candles), {
    timeframe: "minute",
    reference: REFERENCE,
    buyPools: [PAIR_POOL],
    sellPools,
  });

describe("buyUsdFor", () => {
  it("uses the buy token's own USD candle when it has one", async () => {
    const { asked, candles } = loader({
      [`${PAIR_POOL} usd ${TOKEN}`]: { closes: [19n * E15, 21n * E15], lastStart: NOON - MIN },
    });
    const got = await run(candles, [top(USDC_POOL)]);
    expect(got).toEqual({
      usd: {
        value: { value: 21n * E15, base: TOKEN, quote: "usd" },
        source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
        observedAt: NOON - MIN,
        fetchedAt: NOW,
      },
    });
    expect(asked).toEqual([`${PAIR_POOL} usd ${TOKEN}`]);
  });

  it("derives it from the sold token's candle when the buy token has none", async () => {
    // The buy token's pool is too quiet (last candle 10 minutes old); the in-tx USDC pool too.
    const { asked, candles } = loader({
      [`${PAIR_POOL} usd ${TOKEN}`]: { closes: [2n * 10n ** 16n], lastStart: NOON - 10 * MIN },
      [`${QUIET_USDC} usd ${USDC}`]: { closes: [E18], lastStart: NOON - 10 * MIN },
      [`${USDC_POOL} usd ${USDC}`]: {
        closes: [E18, 1_000_200n * 10n ** 12n],
        lastStart: NOON - MIN,
        fetchedAt: NOW - 1_000,
      },
    });
    const got = await run(candles, [top(QUIET_USDC), top(USDC_POOL)]);
    expect(got).toEqual({
      usd: {
        // $1.0002 per USDC ÷ 50 TOKEN per USDC = $0.020004 per TOKEN.
        value: { value: 20_004n * 10n ** 12n, base: TOKEN, quote: "usd" },
        source: {
          id: "geckoterminal",
          endpoint: "GT pool OHLCV minute, derived from the sold token",
        },
        // The older of the two parts: the USDC candle (noon − 1 min) vs the trade (fill − 30 s).
        observedAt: NOON - MIN,
        fetchedAt: NOW - 5_000,
      },
    });
    expect(asked).toEqual([
      `${PAIR_POOL} usd ${TOKEN}`,
      `${QUIET_USDC} usd ${USDC}`,
      `${USDC_POOL} usd ${USDC}`,
    ]);
  });

  it("is null when neither side has a usable USD candle, never a guess", async () => {
    const { candles } = loader({});
    expect(await run(candles, [top(USDC_POOL)])).toEqual({ usd: null });
    expect(await run(candles, [])).toEqual({ usd: null });
  });

  it("is null when the reference has no age or is not buy per sell", async () => {
    const { asked, candles } = loader({
      [`${USDC_POOL} usd ${USDC}`]: { closes: [E18], lastStart: NOON - MIN },
    });
    const ctx = ctxWith(candles);
    const base = { timeframe: "minute" as const, buyPools: [], sellPools: [top(USDC_POOL)] };
    const ageless = { ...REFERENCE, observedAt: null };
    expect(await buyUsdFor(ctx, { ...base, reference: ageless })).toEqual({ usd: null });
    const flipped = { ...REFERENCE, value: { ...REFERENCE.value, base: TOKEN, quote: USDC } };
    expect(await buyUsdFor(ctx, { ...base, reference: flipped })).toEqual({ usd: null });
    expect(asked).toEqual([]);
  });

  it("stops on a budget refusal of the sold token's leg, as for any leg", async () => {
    const { candles } = loader({ [`${USDC_POOL} usd ${USDC}`]: "budget" });
    expect(await run(candles, [top(USDC_POOL)])).toEqual({
      done: { reference: null, unpricedReason: "budget", retryAt: NOW + MIN },
    });
  });
});

describe("a derived dollar value in the row", () => {
  const swap: ParsedSwap = {
    signature: "fill",
    slot: 300_000_000n,
    blockTime: FILL_AT,
    wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
    sell: { mint: USDC, raw: raw(100_000_000n), decimals: 6, program: "spl-token", symbol: "USDC" },
    buy: { mint: TOKEN, raw: raw(4_940_000_000n), decimals: 6, program: "spl-token", symbol: null },
    venue: { programs: [PAIR_POOL], label: "Meteora DLMM" },
    fees: [baseFee(1)],
    anomalous: false,
  };
  const solUsd: Observed<Price> = {
    value: { value: priceE18(150n * E18), base: SOL_MINT, quote: "usd" },
    source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
    observedAt: unixMs(NOON - MIN),
    fetchedAt: NOW,
  };
  const extra = (base: Mint, quote: Mint | "usd") =>
    base === SOL_MINT && quote === "usd" ? solUsd : null;
  const reference = (buyUsd: Observed<Price> | null): FillReference => ({
    price: REFERENCE,
    ageUpperS: 31,
    bandCentiBps: 5_000n as CentiBps,
    evidence: {
      method: "prior_trade",
      pools: [PAIR_POOL],
      tokenParam: [USDC],
      timeframe: "trade",
      lastCandleStart: REFERENCE.observedAt,
      window: { from: (FILL_AT - 200_000) as UnixMs, to: FILL_AT },
      distinctPrices: 3,
      steppedBackFrom: null,
    },
    buyUsd,
  });

  it("sets costUsd and feesUsd for a USDC → token row with no buy USD candle", async () => {
    const { candles } = loader({
      [`${USDC_POOL} usd ${USDC}`]: { closes: [E18], lastStart: NOON - MIN },
    });
    const got = await run(candles, [top(USDC_POOL)]);
    if (!("usd" in got) || got.usd === null) throw new Error("expected a derived value");
    const priced = { reference: reference(got.usd), unpricedReason: null };
    const row = buildFillRow(swap, priced, null, extra);
    expect(row.cost.class).toBe("cost");
    // marketOut 5000 TOKEN, landed 4940: 60 TOKEN at $0.02 = $1.20.
    expect(row.cost.costUsd).toBe(12n * 10n ** 17n);
    // 5,000 lamports at $150 = $0.00075, through TOKEN at $0.02 (rounded against the user).
    expect(row.cost.feesUsd).toBe(75n * 10n ** 13n);
    expect(row.unpricedReason).toBeNull();
  });

  it("leaves both null when neither side is known", () => {
    const row = buildFillRow(
      swap,
      { reference: reference(null), unpricedReason: null },
      null,
      extra,
    );
    expect(row.cost.vsMarketCentiBps).toBe(12_000n);
    expect(row.cost.costUsd).toBeNull();
    expect(row.cost.feesUsd).toBeNull();
  });
});
