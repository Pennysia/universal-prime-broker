import { mint, raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { checkEcho, type Echo, echoStatus } from "./echo";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(1_000_000_000n),
  slippageBps: 50,
  taker: null,
};
// floorAfterSlippage(150_000_000, 50) = 149_250_000
const good: Echo = {
  inMint: SOL,
  outMint: USDC,
  amountIn: "1000000000",
  out: raw(150_000_000n),
  providerMin: raw(149_250_000n),
  slippageBps: 50,
  platformFeeBps: [0, null, undefined, "0"],
};

describe("checkEcho", () => {
  it("accepts an exact echo and returns our floor", () => {
    expect(checkEcho(request, good)).toEqual({ ok: true, floor: 149_250_000n });
    expect(checkEcho(request, { ...good, amountIn: 1_000_000_000n })).toMatchObject({ ok: true });
    const { slippageBps: _, platformFeeBps: __, ...bare } = good;
    expect(checkEcho(request, bare)).toMatchObject({ ok: true });
  });

  it.each([
    ["swapped mints", { inMint: USDC, outMint: SOL }, "mint_mismatch"],
    ["another input mint", { inMint: "x" }, "mint_mismatch"],
    ["another amount", { amountIn: "999999999" }, "amount_mismatch"],
    ["a non-canonical amount", { amountIn: "01000000000" }, "amount_mismatch"],
    ["a numeric amount", { amountIn: 1_000_000_000 }, "amount_mismatch"],
    ["another slippage", { slippageBps: 100 }, "slippage_mismatch"],
    ["slippage as text", { slippageBps: "50" }, "slippage_mismatch"],
    ["a platform fee", { platformFeeBps: [0, 10] }, "platform_fee"],
    ["a platform fee as text", { platformFeeBps: ["25"] }, "platform_fee"],
    ["zero out", { out: raw(0n), providerMin: raw(0n) }, "zero_out"],
    ["a minimum above out", { providerMin: raw(150_000_001n) }, "min_above_out"],
    ["a minimum below our floor", { providerMin: raw(149_249_999n) }, "min_below_floor"],
  ] as const)("refuses %s", (_, change, reason) => {
    expect(checkEcho(request, { ...good, ...change } as Echo)).toEqual({ ok: false, reason });
  });

  it("reports an empty route as no_route and anything else as invalid", () => {
    expect(echoStatus("zero_out")).toBe("no_route");
    expect(echoStatus("platform_fee")).toBe("invalid_response");
    expect(echoStatus("min_below_floor")).toBe("invalid_response");
  });
});
