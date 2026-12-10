import { mint, raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { parseRaptorQuote, raptorQuoteUrl } from "./quote";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};
type Json = Record<string, unknown>;
const capture = () => loadFixture(FIXTURES, "quote-sol-usdc.capture-2026-12-11.json") as Json;

describe("raptorQuoteUrl", () => {
  it("asks with JIT routing off, our slippage and at most two hops", () => {
    const url = raptorQuoteUrl("https://raptor.solanatracker.io", request);
    expect(url.pathname).toBe("/quote");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      inputMint: SOL,
      outputMint: USDC,
      amount: "100000000",
      slippageBps: "50",
      jitRouting: "false",
      maxHops: "2",
    });
  });
});

describe("parseRaptorQuote", () => {
  it("parses the captured quote", () => {
    const parsed = parseRaptorQuote(capture(), request);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.quote).toMatchObject({
      out: 5_903_422n,
      providerMin: 5_873_904n,
      providerImpactPct: 0,
      route: [{ venue: "GoonFi V2", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
    });
    expect(parsed.quote.routeHash).toMatch(/^[0-9a-f]{16}$/);
    expect(parsed.quote.quoteResponse).toEqual(capture());
  });

  it("treats absent quoteId, jitRouting and tokenTransfers as none (spike F14)", () => {
    const { quoteId: _, ...json } = capture();
    expect(parseRaptorQuote({ ...json, jitRouting: false, tokenTransfers: null }, request).ok).toBe(
      true,
    );
  });

  it.each<[string, (j: Json) => Json, string]>([
    ["a JIT quote", (j) => ({ ...j, jitRouting: true }), "jit_routing"],
    ["a transfer fee", (j) => ({ ...j, tokenTransfers: { depositFee: "1" } }), "token_transfers"],
    [
      "a platform fee",
      (j) => ({ ...j, platformFee: { feeBps: 20, chargeBps: 0 } }),
      "platform_fee",
    ],
    [
      "a positive-slippage charge",
      (j) => ({ ...j, platformFee: { feeBps: 0, chargeBps: 5 } }),
      "platform_fee",
    ],
    ["a platform fee that is not an object", (j) => ({ ...j, platformFee: 1 }), "platform_fee"],
    ["another slippage", (j) => ({ ...j, slippageBps: 100 }), "slippage_mismatch"],
    ["another input", (j) => ({ ...j, amountIn: "100000001" }), "amount_mismatch"],
    ["swapped mints", (j) => ({ ...j, inputMint: USDC, outputMint: SOL }), "mint_mismatch"],
    ["a minimum above out", (j) => ({ ...j, minAmountOut: "5903423" }), "min_above_out"],
    ["a minimum below our floor", (j) => ({ ...j, minAmountOut: "5873903" }), "min_below_floor"],
    ["a numeric amount", (j) => ({ ...j, amountOut: 5903422 }), "amounts"],
    ["a numeric quote id", (j) => ({ ...j, quoteId: 7 }), "quote_id"],
    ["no route plan", (j) => ({ ...j, routePlan: [] }), "route_plan"],
    [
      "a share over 100 %",
      (j) => ({ ...j, routePlan: [{ ...(j["routePlan"] as Json[])[0], percent: 101 }] }),
      "route_plan",
    ],
  ])("refuses %s", (_, change, reason) => {
    expect(parseRaptorQuote(change(capture()), request)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason,
    });
  });

  it("reports a zero output as no route", () => {
    const json = { ...capture(), amountOut: "0", minAmountOut: "0" };
    expect(parseRaptorQuote(json, request)).toMatchObject({ ok: false, status: "no_route" });
  });
});
