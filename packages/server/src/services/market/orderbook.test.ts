import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { createTokenOrderbookLoader, resolvePerpSymbol } from "./orderbook";
import type { OrderbookResponse } from "./types";

const SOL = mint("So11111111111111111111111111111111111111112");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const JITOSOL = mint("J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const NOW = unixMs(1_796_904_000_000);

describe("market/orderbook", () => {
  it("maps Solana token symbols to live perp book symbols cleanly", () => {
    expect(resolvePerpSymbol("SOL")).toBe("SOL");
    expect(resolvePerpSymbol("cbBTC")).toBe("BTC");
    expect(resolvePerpSymbol("WBTC")).toBe("BTC");
    expect(resolvePerpSymbol("ETH")).toBe("ETH");
    expect(resolvePerpSymbol("BONK")).toBe("kBONK");
    expect(resolvePerpSymbol("PUMP")).toBe("PUMP");
    expect(resolvePerpSymbol("RAY")).toBe("RAY");
    expect(resolvePerpSymbol("JTO")).toBe("JTO");
    expect(resolvePerpSymbol("ORCA")).toBe("ORCA");
    expect(resolvePerpSymbol("NVDAx")).toBe("NVDA");
    expect(resolvePerpSymbol("GLDx")).toBe("XAU");
    expect(resolvePerpSymbol("USDC")).toBeNull();
    expect(resolvePerpSymbol("JitoSOL")).toBeNull();
  });

  it("returns real L2 orderbook for mapped perp tokens without synthesizing orders", async () => {
    const seen: string[] = [];
    const loader = createTokenOrderbookLoader({
      tokens: REVIEWED_TOKENS,
      loadL2Book: async (symbol): Promise<OrderbookResponse> => {
        seen.push(symbol);
        return {
          symbol,
          mode: "l2",
          venue: "pacifica+phoenix",
          bids: [{ price: 56.4, size: 100, total: 100 }],
          asks: [{ price: 56.42, size: 80, total: 80 }],
          midPrice: 56.41,
          spreadBps: 3.55,
          observedAt: NOW,
          source: "pacifica+phoenix",
          reason: null,
        };
      },
    });

    const solBook = await loader.load(SOL);
    expect(solBook.mode).toBe("l2");
    expect(solBook.symbol).toBe("SOL");
    expect(solBook.mint).toBe(SOL);
    expect(solBook.venue).toBe("pacifica+phoenix");
    expect(solBook.midPrice).toBe(56.41);

    const bonkBook = await loader.load(BONK);
    expect(bonkBook.symbol).toBe("kBONK");
    expect(seen).toEqual(["SOL", "kBONK"]);
  });

  it("derives real spot depth asks (mode: depth) for spot-only tokens and fails closed when unavailable", async () => {
    const loader = createTokenOrderbookLoader({
      tokens: REVIEWED_TOKENS,
      depth: {
        load: async (target) => ({
          mint: target,
          quoteMint: USDC,
          tiers:
            target === JITOSOL
              ? [
                  {
                    sizeUsd: 100,
                    outRaw: "1000000000",
                    impactBps: 0,
                    provider: "jupiter",
                    available: true,
                  },
                  {
                    sizeUsd: 1_000,
                    outRaw: "9900000000",
                    impactBps: 101,
                    provider: "jupiter",
                    available: true,
                  },
                ]
              : [{ sizeUsd: 100, outRaw: null, impactBps: null, provider: null, available: false }],
          observedAt: NOW,
          source: "providers",
        }),
      },
    });

    const jitoBook = await loader.load(JITOSOL);
    expect(jitoBook.mode).toBe("depth");
    expect(jitoBook.venue).toBe("jupiter");
    expect(jitoBook.bids).toEqual([]);
    expect(jitoBook.asks).toHaveLength(2);
    expect(jitoBook.asks[0]?.price).toBe(100);
    expect(jitoBook.asks[1]?.price).toBeCloseTo(101.0101, 3);
    expect(jitoBook.reason).toBeNull();

    const usdcBook = await loader.load(USDC);
    expect(usdcBook.bids).toEqual([]);
    expect(usdcBook.asks).toEqual([]);
    expect(usdcBook.source).toBeNull();
    expect(usdcBook.reason).toBe("no_orderbook");
  });
});
