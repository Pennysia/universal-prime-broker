import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { checkDflowRoute } from "./route";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

const POOL_A = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const POOL_B = "BGm1tav58oGcsQJehL9WXBFXF7D27vZsKefj4xJKD5Y";
const POOL_C = "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv";

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

function leg(overrides: Record<string, unknown> = {}) {
  return {
    venue: "Whirlpool",
    marketKey: POOL_A,
    inputMint: SOL,
    outputMint: USDC,
    inAmount: "100000000",
    outAmount: "18500000",
    inputMintDecimals: 9,
    outputMintDecimals: 6,
    ...overrides,
  };
}

describe("checkDflowRoute", () => {
  it("accepts a direct route, a multi-hop route, a dynamic JIT leg, and a split route", () => {
    const direct = checkDflowRoute([leg()], request, raw(18_500_000n), raw(18_407_500n));
    expect(direct.ok).toBe(true);
    if (direct.ok) {
      expect(direct.hops).toEqual([
        { venue: "Orca Whirlpools", inMint: SOL, outMint: USDC, shareBps: 10_000 },
      ]);
    }

    const multi = checkDflowRoute(
      [
        leg({
          venue: "Meteora DLMM",
          marketKey: POOL_B,
          inputMint: SOL,
          outputMint: JUP,
          inAmount: "100000000",
          outAmount: "25000000",
          outputMintDecimals: 6,
        }),
        leg({
          venue: "Raydium CLMM",
          marketKey: POOL_C,
          inputMint: JUP,
          outputMint: USDC,
          inAmount: "25000000",
          outAmount: "18500000",
          inputMintDecimals: 6,
        }),
      ],
      request,
      raw(18_500_000n),
      raw(18_407_500n),
    );
    expect(multi.ok).toBe(true);
    if (multi.ok) expect(multi.hops).toHaveLength(2);

    const dynamic = checkDflowRoute(
      [leg({ venue: "HumidiFi", marketKey: "jit-router-v1", data: "AQIDBA==" })],
      request,
      raw(18_500_000n),
      raw(18_407_500n),
    );
    expect(dynamic.ok).toBe(true);

    const split = checkDflowRoute(
      [
        leg({ marketKey: POOL_A, inAmount: "60000000", outAmount: "11100000" }),
        leg({
          venue: "Meteora DLMM",
          marketKey: POOL_B,
          inAmount: "40000000",
          outAmount: "7400000",
        }),
      ],
      request,
      raw(18_500_000n),
      raw(18_407_500n),
    );
    expect(split.ok).toBe(true);
    if (split.ok) {
      expect(split.hops.map((h) => h.shareBps)).toEqual([6000, 4000]);
    }
  });

  it("refuses provider minimum looser than our slippage or above out", () => {
    expect(checkDflowRoute([leg()], request, raw(18_500_000n), raw(18_407_499n))).toEqual({
      ok: false,
      reason: "min_below_floor",
    });
    expect(checkDflowRoute([leg()], request, raw(18_500_000n), raw(18_500_001n))).toEqual({
      ok: false,
      reason: "min_above_out",
    });
  });

  it("refuses disconnected mints, stray legs, self-loops, and cycles", () => {
    expect(
      checkDflowRoute([leg({ inputMint: JUP })], request, raw(18_500_000n), raw(18_407_500n)),
    ).toEqual({ ok: false, reason: "route_disconnected" });

    expect(
      checkDflowRoute([leg({ outputMint: JUP })], request, raw(18_500_000n), raw(18_407_500n)),
    ).toEqual({ ok: false, reason: "route_disconnected" });

    expect(
      checkDflowRoute(
        [
          leg(),
          leg({
            marketKey: POOL_B,
            inputMint: JUP,
            outputMint: BONK,
            inAmount: "100",
            outAmount: "200",
          }),
        ],
        request,
        raw(18_500_000n),
        raw(18_407_500n),
      ),
    ).toEqual({ ok: false, reason: "route_disconnected" });

    expect(
      checkDflowRoute(
        [leg({ inputMint: SOL, outputMint: SOL })],
        request,
        raw(18_500_000n),
        raw(18_407_500n),
      ),
    ).toEqual({ ok: false, reason: "route_cycle" });

    expect(
      checkDflowRoute(
        [
          leg({ inputMint: SOL, outputMint: JUP, inAmount: "100000000", outAmount: "50000" }),
          leg({
            marketKey: POOL_B,
            inputMint: JUP,
            outputMint: SOL,
            inAmount: "50000",
            outAmount: "99000000",
          }),
        ],
        request,
        raw(18_500_000n),
        raw(18_407_500n),
      ),
    ).toEqual({ ok: false, reason: "route_cycle" });

    expect(
      checkDflowRoute(
        [
          leg({ inputMint: SOL, outputMint: JUP, inAmount: "100000000", outAmount: "50000" }),
          leg({
            marketKey: POOL_B,
            inputMint: JUP,
            outputMint: BONK,
            inAmount: "25000",
            outAmount: "1000",
          }),
          leg({
            marketKey: POOL_C,
            inputMint: BONK,
            outputMint: JUP,
            inAmount: "1000",
            outAmount: "25000",
          }),
          leg({
            marketKey: POOL_A,
            inputMint: JUP,
            outputMint: USDC,
            inAmount: "50000",
            outAmount: "18500000",
          }),
        ],
        request,
        raw(18_500_000n),
        raw(18_407_500n),
      ),
    ).toEqual({ ok: false, reason: "route_cycle" });
  });

  it("refuses input amount mismatches, unbalanced intermediates, and inflated quoted output", () => {
    expect(
      checkDflowRoute([leg({ inAmount: "99999999" })], request, raw(18_500_000n), raw(18_407_500n)),
    ).toEqual({ ok: false, reason: "route_amount" });

    expect(
      checkDflowRoute(
        [
          leg({ marketKey: POOL_A, inAmount: "50000000", outAmount: "9250000" }),
          leg({ marketKey: POOL_B, inAmount: "49999990", outAmount: "9250000" }),
        ],
        request,
        raw(18_500_000n),
        raw(18_407_500n),
      ),
    ).toEqual({ ok: false, reason: "route_amount" });

    expect(
      checkDflowRoute(
        [
          leg({ inputMint: SOL, outputMint: JUP, inAmount: "100000000", outAmount: "25000000" }),
          leg({
            marketKey: POOL_B,
            inputMint: JUP,
            outputMint: USDC,
            inAmount: "20000000",
            outAmount: "18500000",
          }),
        ],
        request,
        raw(18_500_000n),
        raw(18_407_500n),
      ),
    ).toEqual({ ok: false, reason: "route_unbalanced" });

    expect(
      checkDflowRoute(
        [leg({ outAmount: "18499999" })],
        request,
        raw(18_500_000n),
        raw(18_407_500n),
      ),
    ).toEqual({ ok: false, reason: "output_above_route" });
  });

  it("refuses empty routes, > MAX_ROUTE_HOPS, and empty dynamic data", () => {
    expect(checkDflowRoute([], request, raw(18_500_000n), raw(18_407_500n))).toEqual({
      ok: false,
      reason: "route_plan",
    });
    expect(
      checkDflowRoute([leg({ data: "" })], request, raw(18_500_000n), raw(18_407_500n)),
    ).toEqual({ ok: false, reason: "route_plan" });
    const nine = Array.from({ length: 9 }, () => leg());
    expect(checkDflowRoute(nine, request, raw(18_500_000n), raw(18_407_500n))).toEqual({
      ok: false,
      reason: "route_plan",
    });
  });

  it("keeps routeHash stable across outAmount price ticks and varies it on split or pool changes", () => {
    const tick1 = checkDflowRoute(
      [leg({ outAmount: "18500000" })],
      request,
      raw(18_500_000n),
      raw(18_407_500n),
    );
    const tick2 = checkDflowRoute(
      [leg({ outAmount: "18500001" })],
      request,
      raw(18_500_001n),
      raw(18_407_501n),
    );
    const otherPool = checkDflowRoute(
      [leg({ marketKey: POOL_B, outAmount: "18500000" })],
      request,
      raw(18_500_000n),
      raw(18_407_500n),
    );
    expect(tick1.ok && tick2.ok && otherPool.ok).toBe(true);
    if (!tick1.ok || !tick2.ok || !otherPool.ok) return;
    expect(tick1.routeHash).toBe(tick2.routeHash);
    expect(tick1.routeHash).not.toBe(otherPool.routeHash);

    const splitA = checkDflowRoute(
      [
        leg({ marketKey: POOL_A, inAmount: "60000000", outAmount: "11100000" }),
        leg({ marketKey: POOL_B, inAmount: "40000000", outAmount: "7400000" }),
      ],
      request,
      raw(18_500_000n),
      raw(18_407_500n),
    );
    const splitATick2 = checkDflowRoute(
      [
        leg({ marketKey: POOL_A, inAmount: "60000000", outAmount: "11100500" }),
        leg({ marketKey: POOL_B, inAmount: "40000000", outAmount: "7400500" }),
      ],
      request,
      raw(18_501_000n),
      raw(18_408_495n),
    );
    const splitB = checkDflowRoute(
      [
        leg({ marketKey: POOL_A, inAmount: "50000000", outAmount: "9250000" }),
        leg({ marketKey: POOL_B, inAmount: "50000000", outAmount: "9250000" }),
      ],
      request,
      raw(18_500_000n),
      raw(18_407_500n),
    );
    expect(splitA.ok && splitATick2.ok && splitB.ok).toBe(true);
    if (!splitA.ok || !splitATick2.ok || !splitB.ok) return;
    expect(splitA.routeHash).toBe(splitATick2.routeHash);
    expect(splitA.routeHash).not.toBe(splitB.routeHash);
  });
});
