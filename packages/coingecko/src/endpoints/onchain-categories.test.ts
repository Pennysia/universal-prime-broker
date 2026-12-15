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
        price_change_percentage: { h24: "4.1" },
        volume_usd: { h24: "64000000" },
        transactions: { h24: { buys: 1200, sells: 950 } },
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
      change24hPct: 4.1,
      volume24hUsd: 64_000_000,
      reserveUsd: 15_000_000,
      fdvUsd: null,
      buys24h: 1200,
      sells24h: 950,
      baseTokenMint: mint(SOL),
    });
  });

  it("caches on-chain categories for 30 minutes", async () => {
    const req = onchainCategoriesRequest();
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
