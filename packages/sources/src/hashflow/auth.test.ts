import { address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret } from "@upb/core/model/runtime";
import { describe, expect, it } from "vitest";
import { authHeaders, checkSource, marketMakersUrl, priceLevelsUrl, rfqBody, rfqUrl } from "./auth";
import { HASHFLOW_BASE_URL, SOLANA_CHAIN_ID } from "./program";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("GKTjXZ6FdiWBdQdqBrwNNxq7GbskqzMRoGikXtSXBNjd");

const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

describe("hashflow auth", () => {
  it("builds Authorization header from secret and refuses empty keys", () => {
    const key = secret("hf-test-token");
    expect(authHeaders(key)).toEqual({ Authorization: "hf-test-token" });
    expect(String(key)).toBe("***");
    expect(JSON.stringify(key)).toBe('"***"');
    expect(() => authHeaders(secret("   "))).toThrow(/empty/);
  });

  it("validates the bound source identifier", () => {
    expect(checkSource("  upb-spot  ")).toBe("upb-spot");
    expect(() => checkSource("")).toThrow(/source/);
    expect(() => checkSource("bad source")).toThrow(/source/);
    expect(() => checkSource("bad?source=1")).toThrow(/source/);
  });

  it("builds GET /market-makers URL for Solana mainnet", () => {
    const url = marketMakersUrl(HASHFLOW_BASE_URL, "upb-spot");
    expect(url.origin + url.pathname).toBe("https://api.hashflow.com/taker/v3/market-makers");
    expect(url.searchParams.get("source")).toBe("upb-spot");
    expect(url.searchParams.get("baseChainType")).toBe("solana");
    expect(url.searchParams.get("baseChainId")).toBe(String(SOLANA_CHAIN_ID));
  });

  it("builds GET /price-levels URL with marketMakers[] and no quotToken filter", () => {
    const url = priceLevelsUrl(HASHFLOW_BASE_URL, "upb-spot", ["mm-alpha", "mm-beta"], SOL);
    expect(url.origin + url.pathname).toBe("https://api.hashflow.com/taker/v3/price-levels");
    expect(url.searchParams.get("source")).toBe("upb-spot");
    expect(url.searchParams.get("baseChainType")).toBe("solana");
    expect(url.searchParams.get("baseChainId")).toBe("1000001");
    expect(url.searchParams.get("baseToken")).toBe(SOL);
    expect(url.searchParams.getAll("marketMakers[]")).toEqual(["mm-alpha", "mm-beta"]);
    expect(url.searchParams.has("quotToken")).toBe(false);
    expect(url.searchParams.has("quoteToken")).toBe(false);
    expect(() => priceLevelsUrl(HASHFLOW_BASE_URL, "upb-spot", [], SOL)).toThrow(/market maker/);
  });

  it("builds POST /rfq URL and body without fee, calldata, or effectiveTrader fields", () => {
    expect(rfqUrl(HASHFLOW_BASE_URL).toString()).toBe("https://api.hashflow.com/taker/v3/rfq");
    const request: QuoteRequest = {
      sell: SOL,
      buy: USDC,
      amount: raw(1_000_000_000n),
      slippageBps: 50,
      taker: TAKER,
    };
    const body = rfqBody("upb-spot", request, address(TAKER));
    expect(body).toEqual({
      source: "upb-spot",
      baseChain: { chainType: "solana", chainId: 1_000_001 },
      quoteChain: { chainType: "solana", chainId: 1_000_001 },
      rfqs: [
        {
          baseToken: SOL,
          quoteToken: USDC,
          baseTokenAmount: "1000000000",
          trader: TAKER,
        },
      ],
    });
    const keys = Object.keys(body.rfqs[0]);
    for (const forbidden of [
      "feesBps",
      "effectiveTrader",
      "calldata",
      "quoteTokenAmount",
      "marketMakers",
      "rewardTrader",
    ]) {
      expect(keys).not.toContain(forbidden);
      expect(Object.keys(body)).not.toContain(forbidden);
    }
  });
});
