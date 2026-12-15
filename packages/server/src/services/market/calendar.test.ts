import { mint, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory } from "../../infra/cache";
import { createCalendarLoader } from "./calendar";
import { createMarketProRoutes } from "./intelligence-routes";

const SOL_MINT = mint("So11111111111111111111111111111111111111112");

describe("market calendar & per-token events service", () => {
  it("merges CoinGecko listings + news catalysts, tags Solana tokens, and resolves per-token events", async () => {
    const clock = fixedClock(unixMs(1_797_342_000_000));
    const cache = createCacheFactory({ clock, log: captureLog(), timers: fakeTimers(clock) });
    const loader = createCalendarLoader({
      clock,
      cache,
      coingecko: {
        marketNewsFeed: async () => ({
          ok: true,
          value: [
            {
              title: "Solana ecosystem hits record DEX volume",
              url: "https://example.com/sol-dex",
              imageUrl: null,
              sourceName: "CoinDesk",
              author: "Alex",
              postedAt: unixMs(1_797_340_000_000),
              relatedCoinIds: ["solana"],
            },
          ],
        }),
        coinNews: async (id) => ({
          ok: true,
          value:
            id === "solana"
              ? [
                  {
                    title: "Solana ecosystem hits record DEX volume",
                    url: "https://example.com/sol-dex",
                    imageUrl: null,
                    sourceName: "CoinDesk",
                    author: "Alex",
                    postedAt: unixMs(1_797_340_000_000),
                    relatedCoinIds: ["solana"],
                  },
                  {
                    title: "Firedancer validator upgrade rolls out",
                    url: "https://example.com/firedancer",
                    imageUrl: null,
                    sourceName: "Blockworks",
                    author: null,
                    postedAt: unixMs(1_797_250_000_000),
                    relatedCoinIds: ["solana"],
                  },
                ]
              : [],
        }),
        newCoinsList: async () => ({
          ok: true,
          value: [
            {
              id: "fresh-sol-coin",
              symbol: "FSOL",
              name: "Fresh Sol Coin",
              activatedAt: unixMs(1_797_200_000_000),
            },
          ],
        }),
        solanaPlatformIndex: async () => ({
          ok: true,
          value: {
            byCoinId: new Map([["fresh-sol-coin", SOL_MINT]]),
            byMint: new Map([[SOL_MINT, { id: "solana", symbol: "SOL", name: "Solana" }]]),
            observedAt: clock.now(),
          },
        }),
      },
    });

    const market = await loader.loadMarket();
    expect(market.source).toBe("coingecko");
    expect(market.events).toHaveLength(3);
    expect(market.events[0]?.kind).toBe("news");
    expect(market.events[0]?.solana).toBe(true);
    expect(market.events[2]?.kind).toBe("listing");
    expect(market.events[2]?.solana).toBe(true);

    const solEvents = await loader.loadToken("SOL");
    expect(solEvents.coingeckoId).toBe("solana");
    expect(solEvents.events).toHaveLength(2);
    expect(solEvents.events[0]?.title).toContain("DEX volume");
  });

  it("mounts /api/v1/market/calendar and /api/v1/tokens/:key/events as public routes", () => {
    const clock = fixedClock(unixMs(1_797_342_000_000));
    const cache = createCacheFactory({ clock, log: captureLog(), timers: fakeTimers(clock) });
    const routes = createMarketProRoutes({ coingecko: {}, cache, clock });
    const paths = routes.map((r) => `${r.method} ${r.path} (${r.access})`);
    expect(paths).toContain("GET /api/v1/market/calendar (public)");
    expect(paths).toContain("GET /api/v1/tokens/:key/events (public)");
  });
});
