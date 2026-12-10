/**
 * The prior-trade reference: earlier slots only (a same-slot sandwich leg is never used), the
 * wallet's own trades dropped, anomalous trades dropped, pending inside the index lag, a
 * series that does not reach past the fill is no reference, 10-minute maximum age, the 50 bps
 * band floor, and the own-swap step-back. Constructed trades only (ADR 0004).
 */
import { E18, type Mint, mint, raw, type UnixMs, unixMs, wallet } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { describe, expect, it } from "vitest";
import type { PoolTrade, TradeSeries } from "../endpoints/trades";
import type { PriceFillInput } from "../types";
import { type FillWithSlot, selectPriorTrade, TRADE_BAND_FLOOR, tradePrice } from "./prior-trade";

const SOL = mint("So11111111111111111111111111111111111111112");
const LONG = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const WALLET = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const AT = 1_796_904_000_000;
const SLOT = 300_000_000n;

/** A trade selling `sol` SOL for `long` LONG (or the reverse), `ago` seconds and slots back. */
function trade(
  hash: string,
  ago: number,
  long: bigint,
  options: { slots?: bigint; sender?: string; reverse?: boolean; anomalous?: boolean } = {},
): PoolTrade {
  const sol = E18;
  const amount = long * E18;
  return {
    txHash: hash,
    sender: options.sender ?? OTHER,
    slot: SLOT - (options.slots ?? BigInt(ago * 2 + 1)),
    at: unixMs(AT - ago * 1000),
    fromMint: options.reverse ? LONG : SOL,
    toMint: options.reverse ? SOL : LONG,
    fromAmount: options.reverse ? amount : sol,
    toAmount: options.reverse ? sol : amount,
    anomalous: options.anomalous ?? false,
  };
}

function series(trades: PoolTrade[], fetchedAt: number = AT + INDEX_LAG_MS): TradeSeries {
  const sorted = [...trades].sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0));
  return {
    query: { pool: "pool" },
    trades: sorted,
    truncated: false,
    fetchedAt: unixMs(fetchedAt),
  };
}

function input(own: PriceFillInput["ownSwaps"] = [], slot: bigint | null = SLOT): PriceFillInput {
  const fill: FillWithSlot = {
    signature: "fill",
    wallet: WALLET,
    blockTime: unixMs(AT),
    sell: { mint: SOL, raw: raw(10n ** 9n), decimals: 9 },
    buy: { mint: LONG, raw: raw(1_000n), decimals: 6 },
    accountKeys: [],
    ...(slot === null ? {} : { slot }),
  };
  return { fill, ownSwaps: own, pinnedPools: new Map() };
}

const ownSwap = (signature: string, ago: number, mints: Mint[] = [SOL, LONG]) => ({
  signature,
  blockTime: unixMs(AT - ago * 1000) as UnixMs,
  mints,
});

describe("tradePrice", () => {
  it("is buy per sell whichever way the trade went", () => {
    expect(tradePrice(trade("a", 5, 2000n), SOL, LONG)).toBe(2000n * E18);
    expect(tradePrice(trade("a", 5, 2000n, { reverse: true }), SOL, LONG)).toBe(2000n * E18);
    expect(tradePrice(trade("a", 5, 2000n), LONG, SOL)).toBe(E18 / 2000n);
    expect(tradePrice(trade("a", 5, 2000n), SOL, mint(OTHER))).toBeNull();
  });
});

describe("selectPriorTrade", () => {
  const quiet = [trade("t1", 90, 2000n), trade("t2", 40, 2010n)];

  it("takes the last trade from an earlier slot", () => {
    const got = selectPriorTrade(series(quiet), input());
    expect(got).toMatchObject({ ok: true, trade: { txHash: "t2" }, price: 2010n * E18 });
    if (got.ok) expect(got.ageUpperS).toBe(41);
  });

  it("excludes a same-slot sandwich: the front-run in the fill's slot is never the reference", () => {
    const frontRun = trade("front", 0, 1900n, { slots: 0n });
    const got = selectPriorTrade(series([...quiet, frontRun]), input());
    expect(got.ok && got.trade.txHash).toBe("t2");
    // Without the fill's slot, only earlier seconds count, which also excludes it.
    const noSlot = selectPriorTrade(series([...quiet, frontRun]), input([], null));
    expect(noSlot.ok && noSlot.trade.txHash).toBe("t2");
  });

  it("drops the wallet's own trades: sent by it, or a swap discovery found", () => {
    const mine = trade("mine", 10, 2500n, { sender: WALLET });
    const found = trade("found", 5, 2600n);
    const got = selectPriorTrade(
      series([...quiet, mine, found]),
      input([ownSwap("found", 300, [mint(OTHER)])]),
    );
    expect(got.ok && got.trade.txHash).toBe("t2");
  });

  it("drops anomalous trades", () => {
    const odd = trade("odd", 5, 9000n, { anomalous: true });
    expect(selectPriorTrade(series([...quiet, odd]), input())).toMatchObject({
      trade: { txHash: "t2" },
    });
  });

  it("is pending inside the index lag", () => {
    const early = series(quiet, AT + INDEX_LAG_MS - 1);
    expect(selectPriorTrade(early, input())).toEqual({ ok: false, reason: "pending" });
  });

  it("is no reference when the series does not reach back past the fill", () => {
    const later = series([trade("after", -5, 2000n, { slots: -10n })]);
    expect(selectPriorTrade(later, input())).toEqual({ ok: false, reason: "no_candle" });
    expect(selectPriorTrade(series([]), input())).toEqual({ ok: false, reason: "no_candle" });
  });

  it("is stale past 10 minutes", () => {
    const old = series([trade("old", 601, 2000n)]);
    expect(selectPriorTrade(old, input())).toEqual({ ok: false, reason: "stale" });
  });

  it("bands over the window with a 50 bps floor, and is thin with one price", () => {
    const close = series([trade("a", 60, 2000n), trade("b", 30, 2001n)]);
    const floor = selectPriorTrade(close, input());
    expect(floor.ok && floor.bandCentiBps).toBe(TRADE_BAND_FLOOR);
    // 2000 and 2100 around 2100: half of 100/2100 = 238.1 bps, rounded up.
    const wide = selectPriorTrade(series([trade("a", 60, 2000n), trade("b", 30, 2100n)]), input());
    expect(wide.ok && wide.bandCentiBps).toBe(23_810n);
    const thin = selectPriorTrade(series([trade("a", 30, 2000n)]), input());
    expect(thin).toMatchObject({ ok: true, bandCentiBps: null, distinctPrices: 1 });
  });

  it("steps back before the wallet's own earlier swap, else flags the row", () => {
    const trades = series([trade("a", 120, 2000n), trade("b", 100, 2005n), trade("c", 20, 2300n)]);
    const stepped = selectPriorTrade(trades, input([ownSwap("own", 60)]));
    expect(stepped).toMatchObject({
      ok: true,
      trade: { txHash: "b" },
      steppedBackFrom: "own",
      ownTradeInWindow: false,
    });
    // The band ends at the stepped-back trade: c, after the own swap, is not in it.
    expect(stepped.ok && stepped.bandCentiBps).toBe(TRADE_BAND_FLOOR);
    expect(stepped.ok && stepped.window).toEqual({ from: AT - 260_000, to: AT - 60_000 });
    const nothingBefore = series([trade("c", 20, 2300n)]);
    expect(selectPriorTrade(nothingBefore, input([ownSwap("own", 60)]))).toMatchObject({
      ok: true,
      trade: { txHash: "c" },
      steppedBackFrom: null,
      ownTradeInWindow: true,
    });
  });

  it("steps back only within the 10-minute age, measured from the fill", () => {
    const trades = series([trade("old", 610, 2000n), trade("c", 20, 2300n)]);
    expect(selectPriorTrade(trades, input([ownSwap("own", 300)]))).toMatchObject({
      ok: true,
      trade: { txHash: "c" },
      steppedBackFrom: null,
      ownTradeInWindow: true,
    });
  });

  it("steps back before the earliest own swap in the window, not the latest", () => {
    const trades = series([trade("a", 550, 2000n), trade("b", 300, 2300n)]);
    const got = selectPriorTrade(trades, input([ownSwap("late", 50), ownSwap("early", 500)]));
    expect(got).toMatchObject({ ok: true, trade: { txHash: "a" }, steppedBackFrom: "early" });
  });

  it("does not step back for an own swap after the last trade", () => {
    const got = selectPriorTrade(series(quiet), input([ownSwap("own", 20)]));
    expect(got).toMatchObject({
      ok: true,
      trade: { txHash: "t2" },
      steppedBackFrom: null,
      ownTradeInWindow: false,
    });
    expect(got.ok && got.window.to).toBe(AT);
  });

  it("widens a flagged row's band window back past the own swap, to include its move", () => {
    // The only trade before the own swap is past the 10-minute age: no step-back, flagged.
    const trades = series([
      trade("pre", 610, 2000n),
      trade("x", 580, 2100n),
      trade("y", 100, 2100n),
      trade("z", 10, 2100n),
    ]);
    const got = selectPriorTrade(trades, input([ownSwap("own", 590)]));
    expect(got).toMatchObject({ ok: true, trade: { txHash: "z" }, ownTradeInWindow: true });
    // 2000 → 2100 around 2100: half of 100/2100 = 238.1 bps, not the 50 bps floor.
    expect(got.ok && got.bandCentiBps).toBe(23_810n);
    expect(got.ok && got.window).toEqual({ from: AT - 790_000, to: AT });
  });
});
