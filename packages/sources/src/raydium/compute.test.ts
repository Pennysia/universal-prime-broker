import { mint, raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { parseRaydiumCompute, raydiumComputeUrl } from "./compute";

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
const capture = () => loadFixture(FIXTURES, "compute-sol-usdc.capture-2026-12-11.json") as Json;
const withData = (patch: Json) => {
  const json = capture();
  return { ...json, data: { ...(json["data"] as Json), ...patch } };
};

describe("raydiumComputeUrl", () => {
  it("asks for a v0 swap with our amount and slippage", () => {
    const url = raydiumComputeUrl("https://transaction-v1.raydium.io", request);
    expect(url.pathname).toBe("/compute/swap-base-in");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      inputMint: SOL,
      outputMint: USDC,
      amount: "100000000",
      slippageBps: "50",
      txVersion: "V0",
    });
  });
});

describe("parseRaydiumCompute", () => {
  it("parses the captured quote and keeps the whole envelope", () => {
    const parsed = parseRaydiumCompute(capture(), request);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.compute).toMatchObject({
      out: 5_870_486n,
      providerMin: 5_841_133n,
      providerImpactPct: 0,
      route: [{ venue: "Raydium", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
    });
    expect(parsed.compute.routeHash).toMatch(/^[0-9a-f]{16}$/);
    expect(parsed.compute.envelope).toEqual(capture());
  });

  it("maps success false with ROUTE_NOT_FOUND to no_route", () => {
    const { json } = loadFixture(FIXTURES, "compute-no-route.capture-2026-12-11.json") as {
      json: Json;
    };
    expect(parseRaydiumCompute(json, request)).toEqual({
      ok: false,
      status: "no_route",
      reason: "ROUTE_NOT_FOUND",
    });
  });

  it("treats any other error code as a request we got wrong", () => {
    const json = { id: "x", success: false, version: "V1", msg: "REQ_TX_VERSION_ERROR" };
    expect(parseRaydiumCompute(json, request)).toMatchObject({
      status: "invalid_response",
      reason: "msg_REQ_TX_VERSION_ERROR",
    });
    expect(parseRaydiumCompute({ success: false, msg: "<b>" }, request)).toMatchObject({
      reason: "msg_unknown",
    });
  });

  it("refuses a second hop as no executable route", () => {
    const [hop] = (capture()["data"] as { routePlan: Json[] }).routePlan;
    const json = withData({ routePlan: [hop, hop] });
    expect(parseRaydiumCompute(json, request)).toMatchObject({
      status: "no_route",
      reason: "multi_hop",
    });
  });

  it.each<[string, Json, string]>([
    ["another envelope version", { ...capture(), version: "V2" }, "envelope"],
    ["no success flag", { ...capture(), success: "true" }, "envelope"],
    ["a base-out quote", withData({ swapType: "BaseOut" }), "swap_type"],
    ["a non-canonical amount", withData({ outputAmount: "05870486" }), "amounts"],
    ["a transfer fee on the input", withData({ actualInputAmount: "99000000" }), "transfer_fee"],
    ["a referrer fee", withData({ referrerAmount: "1000" }), "referrer_fee"],
    ["another input mint", withData({ inputMint: USDC }), "mint_mismatch"],
    ["another amount", withData({ inputAmount: "1", actualInputAmount: "1" }), "amount_mismatch"],
    ["another slippage", withData({ slippageBps: 100 }), "slippage_mismatch"],
    ["a minimum below our floor", withData({ otherAmountThreshold: "5000000" }), "min_below_floor"],
    ["an empty route", withData({ routePlan: [] }), "route_plan"],
    [
      "a hop for another pair",
      withData({
        routePlan: [
          {
            poolId: "2QdhepnKRTLjjSqPL1PtKNwqrUkoLee5Gqs8bvZhRdMv",
            inputMint: USDC,
            outputMint: SOL,
          },
        ],
      }),
      "route_plan",
    ],
  ])("refuses %s", (_name, json, reason) => {
    expect(parseRaydiumCompute(json, request)).toMatchObject({ ok: false, reason });
  });

  it("calls an empty output no route", () => {
    const json = withData({ outputAmount: "0", otherAmountThreshold: "0" });
    expect(parseRaydiumCompute(json, request)).toMatchObject({ status: "no_route" });
  });
});
