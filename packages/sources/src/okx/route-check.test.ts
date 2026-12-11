import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseOkxQuote, parseOkxSwapInstruction } from "./parse";
import { checkOkxRouteGraph } from "./route-check";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const hop = (inMint: typeof WSOL, outMint: typeof WSOL, shareBps = 10_000): RouteHop => ({
  venue: "Raydium CLMM",
  inMint,
  outMint,
  shareBps,
});

function quoteFixture(): Record<string, unknown> {
  return structuredClone(
    loadFixture(FIXTURES, "quote-sol-usdc.constructed.json") as Record<string, unknown>,
  );
}

function buildFixture(): Record<string, unknown> {
  return structuredClone(
    loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json") as Record<string, unknown>,
  );
}

describe("checkOkxRouteGraph", () => {
  it("accepts direct, multi-hop, parallel split and diamond DAG routes", () => {
    expect(checkOkxRouteGraph([hop(WSOL, USDC)], WSOL, USDC)).toBeNull();
    expect(checkOkxRouteGraph([hop(WSOL, JUP), hop(JUP, USDC)], WSOL, USDC)).toBeNull();
    expect(
      checkOkxRouteGraph([hop(WSOL, USDC, 6_000), hop(WSOL, USDC, 4_000)], WSOL, USDC),
    ).toBeNull();
    expect(
      checkOkxRouteGraph(
        [hop(WSOL, JUP, 5_000), hop(JUP, USDC, 10_000), hop(WSOL, BONK, 5_000), hop(BONK, USDC)],
        WSOL,
        USDC,
      ),
    ).toBeNull();
  });

  it("refuses empty, disconnected, dead-end, looping, and cyclic routes", () => {
    expect(checkOkxRouteGraph([], WSOL, USDC)).toBe("route_empty");
    expect(checkOkxRouteGraph([hop(WSOL, WSOL)], WSOL, USDC)).toBe("route_self_loop");
    expect(checkOkxRouteGraph([hop(JUP, USDC)], WSOL, USDC)).toBe("route_missing_start");
    expect(checkOkxRouteGraph([hop(WSOL, JUP)], WSOL, USDC)).toBe("route_missing_end");
    expect(checkOkxRouteGraph([hop(WSOL, JUP), hop(JUP, WSOL), hop(WSOL, USDC)], WSOL, USDC)).toBe(
      "route_loops_to_sell",
    );
    expect(checkOkxRouteGraph([hop(WSOL, USDC), hop(USDC, JUP)], WSOL, USDC)).toBe(
      "route_leaves_buy",
    );
    expect(checkOkxRouteGraph([hop(WSOL, USDC), hop(JUP, BONK), hop(BONK, JUP)], WSOL, USDC)).toBe(
      "route_disconnected",
    );
    expect(checkOkxRouteGraph([hop(WSOL, USDC), hop(WSOL, JUP)], WSOL, USDC)).toBe(
      "route_dead_end",
    );
    expect(
      checkOkxRouteGraph(
        [hop(WSOL, JUP), hop(JUP, BONK), hop(BONK, JUP), hop(BONK, USDC)],
        WSOL,
        USDC,
      ),
    ).toBe("route_cycle");
  });
});

describe("route and amount echo mismatches", () => {
  it("refuses mint, amount, chain, mode, and disconnected hop mismatches on quote", () => {
    const badSell = quoteFixture();
    const row1 = (badSell["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    (row1["fromToken"] as Record<string, unknown>)["tokenContractAddress"] = JUP;
    expect(parseOkxQuote(badSell, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "mint_mismatch",
    });

    const badBuy = quoteFixture();
    const row2 = (badBuy["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    (row2["toToken"] as Record<string, unknown>)["tokenContractAddress"] = JUP;
    expect(parseOkxQuote(badBuy, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "mint_mismatch",
    });

    const badAmt = quoteFixture();
    ((badAmt["data"] as Record<string, unknown>[])[0] as Record<string, unknown>)[
      "fromTokenAmount"
    ] = "99999999";
    expect(parseOkxQuote(badAmt, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });

    const zeroOut = quoteFixture();
    ((zeroOut["data"] as Record<string, unknown>[])[0] as Record<string, unknown>)[
      "toTokenAmount"
    ] = "0";
    expect(parseOkxQuote(zeroOut, REQ)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_out",
    });

    const badHop = quoteFixture();
    const row5 = (badHop["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    const hops = row5["dexRouterList"] as Record<string, unknown>[];
    ((hops[0] as Record<string, unknown>)["toToken"] as Record<string, unknown>)[
      "tokenContractAddress"
    ] = JUP;
    expect(parseOkxQuote(badHop, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "route_missing_end",
    });
  });

  it("refuses provider minimum looser than our slippage, above out, or slippage mismatch on build", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    const looseMin = buildFixture();
    // floorAfterSlippage(14_250_000n, 50) = 14_178_750n; 14_178_749 is looser by 1 unit.
    ((looseMin["data"] as Record<string, unknown>)["tx"] as Record<string, unknown>)[
      "minReceiveAmount"
    ] = "14178749";
    expect(parseOkxSwapInstruction(looseMin, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_below_floor",
    });

    const aboveOut = buildFixture();
    ((aboveOut["data"] as Record<string, unknown>)["tx"] as Record<string, unknown>)[
      "minReceiveAmount"
    ] = "14250001";
    expect(parseOkxSwapInstruction(aboveOut, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_above_out",
    });

    const badSlippage = buildFixture();
    ((badSlippage["data"] as Record<string, unknown>)["tx"] as Record<string, unknown>)[
      "slippagePercent"
    ] = "1";
    expect(parseOkxSwapInstruction(badSlippage, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "slippage_mismatch",
    });
  });

  it("refuses SwapArgs on-chain amount, out, or slippage mismatching the response", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    const mutateSwapData = (patch: (buf: Buffer) => void) => {
      const f = buildFixture();
      const swapIx = (
        (f["data"] as Record<string, unknown>)["instructionLists"] as Record<string, unknown>[]
      )[2] as Record<string, unknown>;
      const buf = Buffer.from(swapIx["data"] as string, "base64");
      patch(buf);
      swapIx["data"] = buf.toString("base64");
      return parseOkxSwapInstruction(f, REQ, accounts);
    };

    expect(mutateSwapData((b) => b.writeBigUInt64LE(REQ.amount + 1n, 16))).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_amount",
    });
    expect(mutateSwapData((b) => b.writeBigUInt64LE(14_250_001n, 24))).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_out",
    });
    expect(mutateSwapData((b) => b.writeUInt16LE(100, 32))).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_slippage",
    });
  });
});
