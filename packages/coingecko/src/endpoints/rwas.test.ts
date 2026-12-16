import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createRwaMarketsLoader,
  parseRwaMarkets,
  RWA_MARKETS_TTL_MS,
  rwaMarketsRequest,
} from "./rwas";

const CONSTRUCTED_RWAS = {
  data: [
    {
      id: "ondo-us-dollar-yield",
      symbol: "usdy",
      name: "Ondo US Dollar Yield",
      asset_class: "US Treasuries",
      issuer: "Ondo Finance",
      chain: "solana",
      image: "https://coin-images.coingecko.com/coins/images/31700/large/usdy.png",
      current_price: 1.08,
      market_cap: 450_000_000,
      total_volume: 12_000_000,
      price_change_percentage_24h: 0.02,
      apy: 4.85,
      last_updated: "2026-12-15T12:00:00.000Z",
    },
    {
      id: "pax-gold",
      symbol: "paxg",
      name: "PAX Gold",
      asset_class: "Commodities",
      issuer: "Paxos",
      chain: "ethereum",
      image: "https://evil.example.com/paxg.png",
      price_usd: 2650.5,
      market_cap_usd: 600_000_000,
      volume_24h_usd: null,
      apy: null,
    },
  ],
};

describe("endpoints/rwas", () => {
  it("parses RWA markets, sorts by market cap desc, and filters non-CG images", () => {
    const parsed = parseRwaMarkets(CONSTRUCTED_RWAS, unixMs(1_797_000_000_000));
    expect(parsed?.markets).toHaveLength(2);
    expect(parsed?.markets[0]).toMatchObject({
      id: "pax-gold",
      symbol: "PAXG",
      marketCapUsd: 600_000_000,
      volume24hUsd: null,
      logoUrl: null,
      yieldPct: null,
    });
    expect(parsed?.markets[1]).toMatchObject({
      id: "ondo-us-dollar-yield",
      symbol: "USDY",
      assetClass: "US Treasuries",
      issuer: "Ondo Finance",
      chain: "solana",
      yieldPct: 4.85,
      logoUrl: "https://coin-images.coingecko.com/coins/images/31700/large/usdy.png",
    });
    expect(parseRwaMarkets({ bad: true }, unixMs(1))).toBeNull();
  });

  it("parses live CoinGecko /rwas/markets schema with asset_type and tokenized_market_data", () => {
    const livePayload = [
      {
        id: "gold",
        symbol: "xau",
        name: "Gold",
        asset_type: "commodity",
        image: "https://coin-images.coingecko.com/rwas/images/1/large/gold.png",
        tokenized_market_data: {
          current_price: 3646.04,
          market_cap: 5_154_135_031,
          total_volume: 194_294_366,
          price_change_percentage_24h: -0.91069,
          last_updated: "2026-12-16T11:40:30Z",
        },
      },
    ];
    const parsed = parseRwaMarkets(livePayload, unixMs(1_797_000_000_000));
    expect(parsed?.markets).toHaveLength(1);
    expect(parsed?.markets[0]).toMatchObject({
      id: "gold",
      symbol: "XAU",
      name: "Gold",
      assetClass: "commodity",
      priceUsd: 3646.04,
      marketCapUsd: 5_154_135_031,
      volume24hUsd: 194_294_366,
      change24hPct: -0.91069,
      lastUpdated: unixMs(Date.parse("2026-12-16T11:40:30Z")),
    });
  });

  it("caches in memory for 30 minutes and deduplicates concurrent loads", async () => {
    const req = rwaMarketsRequest();
    expect(req.path).toBe("/rwas/markets");
    const { call, clock, calls } = harness("demo", {
      [routeOf("demo", req)]: { json: CONSTRUCTED_RWAS },
    });
    const load = createRwaMarketsLoader(call, clock);

    const [a, b] = await Promise.all([load(), load()]);
    expect(a.ok && a.value.markets).toHaveLength(2);
    expect(b.ok && b.value.markets).toHaveLength(2);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + RWA_MARKETS_TTL_MS));
    expect((await load()).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });
});
