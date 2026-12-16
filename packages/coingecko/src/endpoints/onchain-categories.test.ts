import { mint, unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createOnchainCategoriesLoader,
  createOnchainCategoryPoolsLoader,
  ONCHAIN_CATEGORIES_TTL_MS,
  ONCHAIN_CATEGORY_POOLS_TTL_MS,
  onchainCategoriesRequest,
  onchainCategoryPoolsRequest,
  parseOnchainCategories,
  parseOnchainCategoryPools,
} from "./onchain-categories";

const POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const SOL = "So11111111111111111111111111111111111111112";

const CONSTRUCTED_CATEGORIES = {
  data: [
    {
      id: "pump-fun",
      type: "category",
      attributes: {
        name: "Pump.fun",
        description: "Solana meme launchpad pools",
        h24_volume_usd: "85000000",
        reserve_in_usd: "42000000",
        fdv_usd: "900000000",
        h24_tx_count: 145000,
        volume_change_percentage: { h1: "3.2", h24: "-1.5" },
      },
    },
  ],
};

const CONSTRUCTED_POOLS = {
  data: [
    {
      id: `solana_${POOL}`,
      type: "pool",
      attributes: {
        address: POOL,
        name: "SOL / USDC",
        base_token_price_usd: "180.5",
        reserve_in_usd: "15000000",
        fdv_usd: null,
        price_change_percentage: { m5: "0.3", h1: "1.2", h6: "2.5", h24: "4.1" },
        volume_usd: { h24: "64000000" },
        transactions: { h24: { buys: 1200, sells: 950, buyers: 400, sellers: 320 } },
        market_cap_usd: "80000000000",
        pool_created_at: "2026-01-01T00:00:00Z",
      },
      relationships: {
        network: { data: { id: "solana" } },
        dex: { data: { id: "pumpswap" } },
        base_token: { data: { id: `solana_${SOL}` } },
      },
    },
  ],
};

describe("endpoints/onchain-categories", () => {
  it("parses on-chain categories and category pools", () => {
    const cats = parseOnchainCategories(CONSTRUCTED_CATEGORIES, unixMs(1_797_000_000_000));
    expect(cats?.categories).toEqual([
      {
        id: "pump-fun",
        name: "Pump.fun",
        description: "Solana meme launchpad pools",
        volume24hUsd: 85_000_000,
        reserveUsd: 42_000_000,
        fdvUsd: 900_000_000,
        txCount24h: 145_000,
        volumeChange1hPct: 3.2,
        volumeChange24hPct: -1.5,
      },
    ]);

    const pools = parseOnchainCategoryPools(
      "pump-fun",
      CONSTRUCTED_POOLS,
      unixMs(1_797_000_000_000),
    );
    expect(pools?.pools[0]).toEqual({
      poolAddress: POOL,
      name: "SOL / USDC",
      network: "solana",
      dex: "pumpswap",
      priceUsd: 180.5,
      change5mPct: 0.3,
      change1hPct: 1.2,
      change6hPct: 2.5,
      change24hPct: 4.1,
      volume24hUsd: 64_000_000,
      reserveUsd: 15_000_000,
      fdvUsd: null,
      marketCapUsd: 80_000_000_000,
      buys24h: 1200,
      sells24h: 950,
      buyers24h: 400,
      sellers24h: 320,
      poolCreatedAt: "2026-01-01T00:00:00Z",
      baseTokenMint: mint(SOL),
      quoteTokenMint: null,
    });

    // Live CoinGecko /onchain/categories/{id}/pools uses flat `h24_volume_usd`.
    const liveShape = parseOnchainCategoryPools(
      "pump-fun",
      {
        data: [
          {
            id: `solana_${POOL}`,
            type: "pool",
            attributes: {
              address: POOL,
              name: "DMR / SOL",
              base_token_price_usd: "0.000839",
              reserve_in_usd: "70534.09",
              fdv_usd: "833890.7",
              price_change_percentage: { m5: "-0.74", h1: "-26.58", h6: "-23.86", h24: "3614.79" },
              h24_volume_usd: "6117248.72",
              pool_created_at: "2026-12-15T19:06:41Z",
            },
            relationships: {
              network: { data: { id: "solana" } },
              dex: { data: { id: "pumpswap" } },
              base_token: { data: { id: `solana_${SOL}` } },
              quote_token: { data: { id: `solana_${SOL}` } },
            },
          },
        ],
      },
      unixMs(1_797_000_000_000),
    );
    expect(liveShape?.pools[0]).toMatchObject({
      volume24hUsd: 6_117_248.72,
      change1hPct: -26.58,
      quoteTokenMint: mint(SOL),
    });
  });

  it("caches on-chain categories for 30 minutes and requests h24 volume sort", async () => {
    const req = onchainCategoriesRequest();
    expect(req.query).toEqual({ sort: "h24_volume_usd_desc" });
    const { call, clock, calls } = harness("analyst", {
      [routeOf("analyst", req)]: { json: CONSTRUCTED_CATEGORIES },
    });
    const load = createOnchainCategoriesLoader(call, clock);

    expect((await load()).ok).toBe(true);
    expect((await load()).ok).toBe(true);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + ONCHAIN_CATEGORIES_TTL_MS));
    expect((await load()).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("validates categoryId and caches category pools for 5 minutes", async () => {
    const req = onchainCategoryPoolsRequest("pump-fun");
    expect(req.path).toBe("/categories/pump-fun/pools");
    expect(req.query).toEqual({ sort: "h24_volume_usd_desc" });
    const { call, clock, calls } = harness("analyst", {
      [routeOf("analyst", req)]: { json: CONSTRUCTED_POOLS },
    });
    const load = createOnchainCategoryPoolsLoader(call, clock);

    expect(await load("bad category!")).toMatchObject({ ok: false, reason: "not_found" });
    expect(calls).toHaveLength(0);

    const res = await load("pump-fun");
    expect(res.ok && res.value.pools).toHaveLength(1);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + ONCHAIN_CATEGORY_POOLS_TTL_MS));
    expect((await load("pump-fun")).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });
});
