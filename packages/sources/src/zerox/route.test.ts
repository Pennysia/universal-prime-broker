import { readFileSync } from "node:fs";
import { floorAfterSlippage } from "@upb/core/bps";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseZeroxResponse } from "./parse";
import { ZEROX_NATIVE_SOL } from "./program";
import { checkZeroxRoute } from "./route";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");

const POOL_A = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const POOL_B = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const WHIRLPOOL = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const RAYDIUM_CLMM = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const OUT = raw(14_850_000n);
const FLOOR = floorAfterSlippage(OUT, 50);

function leg(overrides: Record<string, unknown> = {}) {
  return {
    amount_in: "100000000",
    amount_out: "14850000",
    dex_address: POOL_A,
    dex_label: "Whirlpool",
    dex_program_id: WHIRLPOOL,
    ppb: 1_000_000_000,
    token_in: SOL,
    token_out: USDC,
    ...overrides,
  };
}

describe("checkZeroxRoute", () => {
  it("accepts a single-hop route at the exact slippage floor", () => {
    const res = checkZeroxRoute([leg()], request, OUT, FLOOR);
    if (!res.ok) throw new Error(res.reason);
    expect(res.hops).toEqual([
      { venue: "Orca Whirlpools", inMint: SOL, outMint: USDC, shareBps: 10_000 },
    ]);
    expect(res.routeHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("accepts multi-hop and split routes with ±1 raw unit rounding per first-hop leg", () => {
    const multiHop = [
      leg({ token_in: SOL, token_out: USDT, amount_in: "100000001", amount_out: "14855000" }),
      leg({
        dex_address: POOL_B,
        dex_program_id: RAYDIUM_CLMM,
        dex_label: "Raydium CLMM",
        token_in: USDT,
        token_out: USDC,
        amount_in: "14855000",
        amount_out: "14850000",
      }),
    ];
    const multiRes = checkZeroxRoute(multiHop, request, OUT, FLOOR);
    if (!multiRes.ok) throw new Error(multiRes.reason);
    expect(multiRes.hops).toEqual([
      { venue: "Orca Whirlpools", inMint: SOL, outMint: USDT, shareBps: 10_000 },
      { venue: "Raydium CLMM", inMint: USDT, outMint: USDC, shareBps: 10_000 },
    ]);

    const split = [
      leg({ amount_in: "60000001", amount_out: "8910000", ppb: 600_000_000 }),
      leg({
        dex_address: POOL_B,
        dex_program_id: RAYDIUM_CLMM,
        dex_label: "Raydium CLMM",
        amount_in: "40000001",
        amount_out: "5940000",
        ppb: 1_000_000_000,
      }),
    ];
    const splitRes = checkZeroxRoute(split, request, OUT, FLOOR);
    if (!splitRes.ok) throw new Error(splitRes.reason);
    expect(splitRes.hops).toEqual([
      { venue: "Orca Whirlpools", inMint: SOL, outMint: USDC, shareBps: 6_000 },
      { venue: "Raydium CLMM", inMint: SOL, outMint: USDC, shareBps: 4_000 },
    ]);

    const threeWay = [
      leg({ amount_in: "50000000", amount_out: "7425000", ppb: 500_000_000 }),
      leg({
        dex_address: POOL_B,
        dex_program_id: RAYDIUM_CLMM,
        dex_label: "Raydium CLMM",
        amount_in: "30000000",
        amount_out: "4455000",
        ppb: 600_000_000,
      }),
      leg({ amount_in: "20000000", amount_out: "2970000", ppb: 1_000_000_000 }),
    ];
    const threeWayRes = checkZeroxRoute(threeWay, request, OUT, FLOOR);
    if (!threeWayRes.ok) throw new Error(threeWayRes.reason);
    expect(threeWayRes.hops.map((h) => h.shareBps)).toEqual([5_000, 3_000, 2_000]);
  });

  it("refuses a minimum looser than our slippage floor by even 1 raw unit", () => {
    expect(checkZeroxRoute([leg()], request, OUT, raw(FLOOR - 1n))).toEqual({
      ok: false,
      reason: "min_below_floor",
    });
  });

  it("refuses routes whose mints do not connect sell to buy", () => {
    expect(checkZeroxRoute([leg({ token_in: USDT })], request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "route_sell_mint",
    });
    expect(checkZeroxRoute([leg({ token_out: USDT })], request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "route_buy_mint",
    });
    const disconnected = [
      leg({ token_in: SOL, token_out: USDT, amount_in: "100000000", amount_out: "14850000" }),
      leg({ token_in: JUP, token_out: USDC, amount_in: "14850000", amount_out: "14850000" }),
    ];
    expect(checkZeroxRoute(disconnected, request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "route_disconnected",
    });
  });

  it("refuses native SOL sentinel mints in the route plan", () => {
    expect(checkZeroxRoute([leg({ token_in: ZEROX_NATIVE_SOL })], request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "native_sol_mint",
    });
    expect(checkZeroxRoute([leg({ token_out: ZEROX_NATIVE_SOL })], request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "native_sol_mint",
    });
  });

  it("refuses spend discrepancies larger than 1 raw unit per first-hop leg", () => {
    expect(checkZeroxRoute([leg({ amount_in: "100000002" })], request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "amount_mismatch",
    });
    expect(checkZeroxRoute([leg({ amount_in: "99999998" })], request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "amount_mismatch",
    });
    const splitOver = [
      leg({ amount_in: "60000002", amount_out: "8910000", ppb: 600_000_000 }),
      leg({ amount_in: "40000001", amount_out: "5940000", ppb: 1_000_000_000 }),
    ];
    expect(checkZeroxRoute(splitOver, request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "amount_mismatch",
    });
  });

  it("refuses quoted amount_out exceeding total route output", () => {
    expect(checkZeroxRoute([leg({ amount_out: "14849999" })], request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "output_above_route",
    });
  });

  it("refuses self-loops, buy/sell cycles, intermediate cycles, and unconsumed dead-end branches", () => {
    // Double-counted routedOut via buy -> intermediate -> buy cycle.
    const doubleCounted = [
      leg({ token_in: SOL, token_out: USDC, amount_in: "100000000", amount_out: "14850000" }),
      leg({ token_in: USDC, token_out: USDT, amount_in: "14850000", amount_out: "14850000" }),
      leg({ token_in: USDT, token_out: USDC, amount_in: "14850000", amount_out: "14850000" }),
    ];
    const doubledOut = raw(29_700_000n);
    expect(
      checkZeroxRoute(doubleCounted, request, doubledOut, floorAfterSlippage(doubledOut, 50)),
    ).toEqual({ ok: false, reason: "route_cycle" });

    // Self-loop inflating gross spend.
    const selfLoop = [
      leg({ token_in: SOL, token_out: SOL, amount_in: "50000000", amount_out: "50000000" }),
      leg({ token_in: SOL, token_out: USDC, amount_in: "50000000", amount_out: "7400000" }),
    ];
    expect(
      checkZeroxRoute(selfLoop, request, raw(7_400_000n), floorAfterSlippage(raw(7_400_000n), 50)),
    ).toEqual({ ok: false, reason: "route_cycle" });

    // Cycle back into request.sell.
    const sellCycle = [
      leg({ token_in: SOL, token_out: USDT, amount_in: "50000000", amount_out: "7500000" }),
      leg({ token_in: USDT, token_out: SOL, amount_in: "7500000", amount_out: "50000000" }),
      leg({ token_in: SOL, token_out: USDC, amount_in: "50000000", amount_out: "7400000" }),
    ];
    expect(
      checkZeroxRoute(sellCycle, request, raw(7_400_000n), floorAfterSlippage(raw(7_400_000n), 50)),
    ).toEqual({ ok: false, reason: "route_cycle" });

    // Cycle between two intermediate mints.
    const midCycle = [
      leg({ token_in: SOL, token_out: USDT, amount_in: "100000000", amount_out: "15000000" }),
      leg({ token_in: USDT, token_out: JUP, amount_in: "15000000", amount_out: "15000000" }),
      leg({ token_in: JUP, token_out: USDT, amount_in: "15000000", amount_out: "15000000" }),
      leg({ token_in: USDT, token_out: USDC, amount_in: "15000000", amount_out: "14850000" }),
    ];
    expect(checkZeroxRoute(midCycle, request, OUT, FLOOR)).toEqual({
      ok: false,
      reason: "route_cycle",
    });

    // Unconsumed dead-end branch (90% of input stuck in USDT).
    const deadEnd = [
      leg({ token_in: SOL, token_out: USDT, amount_in: "90000000", amount_out: "13000000" }),
      leg({ token_in: SOL, token_out: USDC, amount_in: "10000000", amount_out: "1485000" }),
    ];
    const smallOut = raw(1_485_000n);
    expect(checkZeroxRoute(deadEnd, request, smallOut, floorAfterSlippage(smallOut, 50))).toEqual({
      ok: false,
      reason: "route_unconsumed",
    });

    // Partially consumed intermediate mint.
    const partial = [
      leg({ token_in: SOL, token_out: USDT, amount_in: "90000000", amount_out: "13000000" }),
      leg({ token_in: USDT, token_out: USDC, amount_in: "1000000", amount_out: "1000000" }),
      leg({ token_in: SOL, token_out: USDC, amount_in: "10000000", amount_out: "1485000" }),
    ];
    expect(checkZeroxRoute(partial, request, smallOut, floorAfterSlippage(smallOut, 50))).toEqual({
      ok: false,
      reason: "route_unconsumed",
    });

    // Depth-first split through a shared intermediate mint remains valid.
    const depthFirst = [
      leg({
        token_in: SOL,
        token_out: USDT,
        amount_in: "60000000",
        amount_out: "9000000",
        ppb: 600_000_000,
      }),
      leg({
        dex_address: POOL_B,
        dex_program_id: RAYDIUM_CLMM,
        dex_label: "Raydium CLMM",
        token_in: USDT,
        token_out: USDC,
        amount_in: "9000000",
        amount_out: "8910000",
        ppb: 1_000_000_000,
      }),
      leg({
        token_in: SOL,
        token_out: USDT,
        amount_in: "40000000",
        amount_out: "6000000",
        ppb: 1_000_000_000,
      }),
      leg({
        dex_address: POOL_B,
        dex_program_id: RAYDIUM_CLMM,
        dex_label: "Raydium CLMM",
        token_in: USDT,
        token_out: USDC,
        amount_in: "6000000",
        amount_out: "5940000",
        ppb: 1_000_000_000,
      }),
    ];
    const df = checkZeroxRoute(depthFirst, request, OUT, FLOOR);
    if (!df.ok) throw new Error(df.reason);
    expect(df.hops.map((h) => h.shareBps)).toEqual([6_000, 6_000, 4_000, 4_000]);
  });

  it("wires route and slippage refusals into parseZeroxResponse", async () => {
    const mine = await takerAccounts(TAKER, SOL, USDC);
    if (mine === null) throw new Error("reviewed mints");
    const base = JSON.parse(
      readFileSync(new URL("swap-instructions-sol-usdc.constructed.json", FIXTURES), "utf8"),
    ) as Record<string, unknown>;
    expect(parseZeroxResponse({ ...base, min_amount_out: 14_775_749 }, request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_below_floor",
    });
    expect(
      parseZeroxResponse({ ...base, route_plan: [leg({ amount_in: "50000000" })] }, request, mine),
    ).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });
  });
});
