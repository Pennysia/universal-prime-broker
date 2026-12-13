import { readFileSync } from "node:fs";
import { floorAfterSlippage } from "@upb/core/bps";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseTitanJson, parseTitanSwap } from "./parse";
import { parseTitanRoute } from "./route";

const FIXTURE_URL = new URL("./fixtures/quote-sol-usdc.docs.json", import.meta.url);
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const POOL_A = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const POOL_B = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(1_000_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

function step(
  overrides: Partial<{
    ammKey: string;
    label: string;
    inputMint: string;
    outputMint: string;
    inAmount: number | bigint;
    outAmount: number | bigint;
    allocPpb: number;
  }> = {},
) {
  return {
    ammKey: POOL_A,
    label: "Whirlpool",
    inputMint: SOL,
    outputMint: USDC,
    inAmount: 1_000_000_000,
    outAmount: 100_781_959,
    allocPpb: 1_000_000_000,
    ...overrides,
  };
}

describe("parseTitanRoute", () => {
  it("accepts a connected multi-hop route", () => {
    const steps = [
      step({ outputMint: USDT, outAmount: 100_800_000 }),
      step({
        ammKey: POOL_B,
        label: "Raydium",
        inputMint: USDT,
        outputMint: USDC,
        inAmount: 100_800_000,
        outAmount: 100_781_959,
      }),
    ];
    const result = parseTitanRoute(steps, request, raw(100_781_959n));
    if (!result.ok) throw new Error(result.reason);
    expect(result.hops).toEqual([
      { venue: "Orca Whirlpools", inMint: SOL, outMint: USDT, shareBps: 10_000 },
      { venue: "Raydium AMM", inMint: USDT, outMint: USDC, shareBps: 10_000 },
    ]);
  });

  it("accepts a split route whose sell-leg amounts and allocations sum to the order", () => {
    const steps = [
      step({ inAmount: 600_000_000, outAmount: 60_500_000, allocPpb: 600_000_000 }),
      step({
        ammKey: POOL_B,
        label: "Raydium",
        inAmount: 400_000_000,
        outAmount: 40_281_959,
        allocPpb: 400_000_000,
      }),
    ];
    const result = parseTitanRoute(steps, request, raw(100_781_959n));
    if (!result.ok) throw new Error(result.reason);
    expect(result.hops.map((h) => h.shareBps)).toEqual([6_000, 4_000]);
  });

  it("accepts a split route with 1-base-unit integer floor dust per split leg", () => {
    const steps = [
      step({ inAmount: 998_739_174, outAmount: 100_654_880, allocPpb: 998_739_174 }),
      step({
        ammKey: POOL_B,
        label: "Meteora DLMM",
        inAmount: 1_260_825,
        outAmount: 127_078,
        allocPpb: 1_260_826,
      }),
    ];
    const result = parseTitanRoute(steps, request, raw(100_781_959n));
    expect(result.ok).toBe(true);
  });

  it("accepts a diamond split route", () => {
    const steps = [
      step({
        outputMint: USDT,
        inAmount: 500_000_000,
        outAmount: 50_400_000,
        allocPpb: 500_000_000,
      }),
      step({
        ammKey: POOL_B,
        inputMint: USDT,
        outputMint: USDC,
        inAmount: 50_400_000,
        outAmount: 50_391_000,
        allocPpb: 500_000_000,
      }),
      step({
        ammKey: POOL_B,
        inAmount: 500_000_000,
        outAmount: 50_390_959,
        allocPpb: 500_000_000,
      }),
    ];
    expect(parseTitanRoute(steps, request, raw(100_781_959n)).ok).toBe(true);
  });

  const mismatches: [string, unknown[], string][] = [
    ["wrong start mint", [step({ inputMint: JUP })], "route_mints"],
    ["wrong end mint", [step({ outputMint: JUP })], "route_mints"],
    [
      "disconnected middle hops",
      [
        step({ outputMint: USDT, outAmount: 50_000_000 }),
        step({ inputMint: JUP, outputMint: USDC, inAmount: 50_000_000 }),
      ],
      "route_mints",
    ],
    [
      "an extra stray hop",
      [step(), step({ inputMint: USDT, outputMint: JUP, inAmount: 1, outAmount: 1 })],
      "route_mints",
    ],
    ["a self-loop hop", [step({ inputMint: SOL, outputMint: SOL })], "route_mints"],
    [
      "a cycle returning to the sell mint",
      [
        step({ outputMint: USDT }),
        step({ inputMint: USDT, outputMint: SOL }),
        step({ inputMint: USDT, outputMint: USDC }),
      ],
      "route_cycle",
    ],
    ["sell-leg amount mismatch", [step({ inAmount: 999_999_999 })], "route_amount"],
    [
      "split sell-leg amounts not summing to request.amount",
      [
        step({ inAmount: 600_000_000, outAmount: 60_000_000, allocPpb: 600_000_000 }),
        step({ inAmount: 300_000_000, outAmount: 40_781_959, allocPpb: 400_000_000 }),
      ],
      "route_amount",
    ],
    [
      "split allocPpb not summing to 1e9",
      [
        step({ inAmount: 500_000_000, outAmount: 50_000_000, allocPpb: 500_000_000 }),
        step({ inAmount: 500_000_000, outAmount: 50_781_959, allocPpb: 400_000_000 }),
      ],
      "route_alloc",
    ],
    [
      "buy-leg output smaller than quoted outAmount",
      [step({ outAmount: 100_781_958 })],
      "route_out_amount",
    ],
  ];

  it.each(mismatches)("refuses %s", (_label, steps, reason) => {
    expect(parseTitanRoute(steps, request, raw(100_781_959n))).toEqual({ ok: false, reason });
  });
});

describe("parseTitanSwap echo and slippage floor checks", () => {
  const fixture = () =>
    parseTitanJson(readFileSync(FIXTURE_URL, "utf8")) as Record<string, unknown> & {
      quotes: { Titan: Record<string, unknown> };
    };

  it("refuses looser slippage, missing slippage, mint mismatch and amount mismatch", async () => {
    const mine = await takerAccounts(TAKER, SOL, USDC);
    if (mine === null) throw new Error("reviewed mints");

    const looser = fixture();
    looser.quotes.Titan["slippageBps"] = 100;
    expect(parseTitanSwap(looser, request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "slippage_mismatch",
    });

    const missingSlip = fixture();
    delete missingSlip.quotes.Titan["slippageBps"];
    expect(parseTitanSwap(missingSlip, request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "slippage_mismatch",
    });

    const wrongMint = fixture();
    wrongMint["outputMint"] = USDT;
    expect(parseTitanSwap(wrongMint, request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "mint_mismatch",
    });

    const wrongTopAmount = fixture();
    wrongTopAmount["amount"] = 999_999_999;
    expect(parseTitanSwap(wrongTopAmount, request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });

    const wrongRouteAmount = fixture();
    wrongRouteAmount.quotes.Titan["inAmount"] = 999_999_999;
    expect(parseTitanSwap(wrongRouteAmount, request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });
  });

  it("derives providerMin strictly as bigint floorAfterSlippage (rounded down)", async () => {
    const mine = await takerAccounts(TAKER, SOL, USDC);
    if (mine === null) throw new Error("reviewed mints");
    const parsed = parseTitanSwap(fixture(), request, mine);
    if (!parsed.ok) throw new Error(parsed.reason);
    const expectedFloor = floorAfterSlippage(parsed.build.out, request.slippageBps);
    expect(parsed.build.providerMin).toBe(expectedFloor);
    expect(parsed.build.providerMin * 10_000n).toBeLessThanOrEqual(
      parsed.build.out * BigInt(10_000 - request.slippageBps),
    );
  });
});
