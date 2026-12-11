import { readFileSync } from "node:fs";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { UNSAFE_INTEGER } from "@upb/solana/json";
import { describe, expect, it } from "vitest";
import { parseDflowQuote, parseDflowQuoteText } from "./parse";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

const solUsdcRequest: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const usdcSolRequest: QuoteRequest = {
  sell: USDC,
  buy: SOL,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

function readFixture(name: string): string {
  return readFileSync(new URL(name, FIXTURES), "utf8");
}

function loadSolUsdcJson() {
  return JSON.parse(readFixture("quote-sol-usdc.constructed.json")) as Record<string, unknown>;
}

describe("parseDflowQuote", () => {
  it("parses the constructed SOL → USDC fixture from JSON text", () => {
    const parsed = parseDflowQuoteText(
      readFixture("quote-sol-usdc.constructed.json"),
      solUsdcRequest,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(18_500_000n);
    expect(parsed.quote.providerMin).toBe(18_407_500n);
    expect(parsed.quote.providerImpactPct).toBeCloseTo(0.08, 6);
    expect(parsed.quote.route).toEqual([
      { venue: "Orca Whirlpools", inMint: SOL, outMint: USDC, shareBps: 10_000 },
    ]);
    expect(parsed.quote.routeHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("parses a two-hop USDC → SOL fixture", () => {
    const parsed = parseDflowQuoteText(
      readFixture("quote-usdc-sol.constructed.json"),
      usdcSolRequest,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(540_000_000n);
    expect(parsed.quote.providerMin).toBe(537_300_000n);
    expect(parsed.quote.route).toHaveLength(2);
    expect(parsed.quote.route[0]?.venue).toBe("Meteora DLMM");
    expect(parsed.quote.route[1]?.venue).toBe("Raydium CLMM");
  });

  it("reads u64 amounts above 2^53 - 1 as exact bigints from JSON text", () => {
    const bigIn = 9_007_199_254_740_993n;
    const bigOut = 18_446_744_073_709_551_615n;
    const bigMin = (bigOut * 9_950n) / 10_000n;
    const text = JSON.stringify({
      ...loadSolUsdcJson(),
      inAmount: bigIn.toString(),
      outAmount: bigOut.toString(),
      otherAmountThreshold: bigMin.toString(),
      minOutAmount: bigMin.toString(),
      routePlan: [
        {
          venue: "Whirlpool",
          marketKey: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
          inputMint: SOL,
          outputMint: USDC,
          inAmount: bigIn.toString(),
          outAmount: bigOut.toString(),
          inputMintDecimals: 9,
          outputMintDecimals: 6,
        },
      ],
    });
    const parsed = parseDflowQuoteText(text, { ...solUsdcRequest, amount: raw(bigIn) });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(bigOut);
    expect(parsed.quote.providerMin).toBe(bigMin);
  });

  it("refuses numeric token amounts, UNSAFE_INTEGER, and malformed JSON", () => {
    const numericOut = { ...loadSolUsdcJson(), outAmount: 18500000 };
    expect(parseDflowQuote(numericOut, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amounts",
    });
    const unsafe = { ...loadSolUsdcJson(), contextSlot: UNSAFE_INTEGER };
    expect(parseDflowQuote(unsafe, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_unsafe",
    });
    expect(parseDflowQuoteText("{not json", solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "invalid_json",
    });
  });

  it("refuses platform fees, transfer fees, Jito bundle quotes, and minOut mismatches", () => {
    const withFee = {
      ...loadSolUsdcJson(),
      platformFee: { amount: "18500", feeBps: 10, mode: "outputMint" },
    };
    expect(parseDflowQuote(withFee, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    const zeroFee = {
      ...loadSolUsdcJson(),
      platformFee: { amount: "0", feeBps: 0, mode: "outputMint" },
    };
    expect(parseDflowQuote(zeroFee, solUsdcRequest).ok).toBe(true);

    const withTransferFee = { ...loadSolUsdcJson(), outTransferFee: "100" };
    expect(parseDflowQuote(withTransferFee, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "transfer_fee",
    });

    for (const jitoVal of [true, "true", "false", 1, {}]) {
      expect(
        parseDflowQuote({ ...loadSolUsdcJson(), forJitoBundle: jitoVal }, solUsdcRequest),
      ).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "for_jito_bundle",
      });
    }
    for (const okJito of [false, null, undefined]) {
      const copy = loadSolUsdcJson();
      if (okJito === undefined) delete copy["forJitoBundle"];
      else copy["forJitoBundle"] = okJito;
      expect(parseDflowQuote(copy, solUsdcRequest).ok).toBe(true);
    }

    const hugeImpact = parseDflowQuote(
      { ...loadSolUsdcJson(), priceImpactPct: "1e308" },
      solUsdcRequest,
    );
    expect(hugeImpact.ok).toBe(true);
    if (hugeImpact.ok) expect(hugeImpact.quote.providerImpactPct).toBeNull();

    const mismatchMin = { ...loadSolUsdcJson(), minOutAmount: "18407499" };
    expect(parseDflowQuote(mismatchMin, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_out_mismatch",
    });
  });

  it("maps zero output to no_route and refuses echo mismatches", () => {
    const zeroOut = {
      ...loadSolUsdcJson(),
      outAmount: "0",
      otherAmountThreshold: "0",
      minOutAmount: "0",
    };
    expect(parseDflowQuote(zeroOut, solUsdcRequest)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_out",
    });

    const looseMin = {
      ...loadSolUsdcJson(),
      otherAmountThreshold: "18407499",
      minOutAmount: "18407499",
    };
    expect(parseDflowQuote(looseMin, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_below_floor",
    });

    const wrongSlippage = { ...loadSolUsdcJson(), slippageBps: 100 };
    expect(parseDflowQuote(wrongSlippage, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "slippage_mismatch",
    });

    for (const badSlip of [undefined, null, "50", 50.5]) {
      const copy = loadSolUsdcJson();
      if (badSlip === undefined) delete copy["slippageBps"];
      else copy["slippageBps"] = badSlip;
      expect(parseDflowQuote(copy, solUsdcRequest)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "slippage_mismatch",
      });
    }
  });
});
