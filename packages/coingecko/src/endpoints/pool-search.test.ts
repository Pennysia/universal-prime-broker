import { mint, unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createSolanaSearchPoolsLoader,
  createSolanaTopPoolsLoader,
  POOL_SEARCH_TTL_MS,
  parseSolanaPoolList,
  solanaSearchPoolsRequest,
  solanaTopPoolsRequest,
  TOP_POOLS_TTL_MS,
} from "./pool-search";

const POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const CONSTRUCTED_POOLS = {
  data: [
    {
      id: `solana_${POOL}`,
      type: "pool",
      attributes: {
        address: POOL,
        name: "SOL / USDC",
        base_token_price_usd: "180.25",
        reserve_in_usd: "42000000",
        fdv_usd: "90000000000",
        market_cap_usd: null,
        pool_created_at: "2023-05-01T00:00:00Z",
        price_change_percentage: { h1: "0.45", h24: "-2.1" },
        volume_usd: { h24: "125000000" },
        transactions: { h24: { buys: 4200, sells: 3900 } },
      },
      relationships: {
        dex: { data: { id: "raydium" } },
        base_token: { data: { id: `solana_${SOL}` } },
        quote_token: { data: { id: `solana_${USDC}` } },
      },
    },
    {
      id: "solana_bad",
      type: "pool",
      attributes: { address: "invalid!", name: "BAD" },
    },
  ],
};

describe("endpoints/pool-search", () => {
  it("parses JSON:API pool payloads and keeps missing numbers null", () => {
    const parsed = parseSolanaPoolList(CONSTRUCTED_POOLS, unixMs(1_797_000_000_000));
    expect(parsed?.pools).toHaveLength(1);
    expect(parsed?.pools[0]).toEqual({
      poolAddress: POOL,
      name: "SOL / USDC",
      dex: "raydium",
      priceUsd: 180.25,
      change1hPct: 0.45,
      change24hPct: -2.1,
      volume24hUsd: 125_000_000,
      reserveUsd: 42_000_000,
      fdvUsd: 90_000_000_000,
      marketCapUsd: null,
      buys24h: 4200,
      sells24h: 3900,
      poolCreatedAt: Date.parse("2023-05-01T00:00:00Z"),
      baseTokenMint: mint(SOL),
      quoteTokenMint: mint(USDC),
    });
  });

  it("rejects empty or oversized search queries without spending a call", async () => {
    const { call, clock, calls } = harness("demo", {});
    const search = createSolanaSearchPoolsLoader(call, clock);
    expect(await search("   ")).toMatchObject({ ok: false, reason: "bad_response" });
    expect(await search("x".repeat(101))).toMatchObject({ ok: false, reason: "bad_response" });
    expect(calls).toHaveLength(0);
  });

  it("searches Solana pools with 2m in-memory TTL and case-insensitive cache key", async () => {
    const req = solanaSearchPoolsRequest("SOL");
    expect(req.path).toBe("/search/pools");
    expect(req.query).toEqual({ query: "SOL", network: "solana" });

    const { call, clock, calls } = harness("demo", {
      [routeOf("demo", req)]: { json: CONSTRUCTED_POOLS },
    });
    const search = createSolanaSearchPoolsLoader(call, clock);
    const first = await search("SOL");
    expect(first.ok && first.value.pools[0]?.poolAddress).toBe(POOL);
    expect((await search("  sol  ")).ok).toBe(true);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + POOL_SEARCH_TTL_MS));
    expect((await search("SOL")).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("loads top Solana pools by page with 2m TTL and rejects invalid page numbers", async () => {
    const req = solanaTopPoolsRequest(2);
    expect(req.path).toBe("/networks/solana/pools");
    expect(req.query).toEqual({ page: "2" });

    const { call, clock, calls } = harness("demo", {
      [routeOf("demo", req)]: { json: CONSTRUCTED_POOLS },
    });
    const topPools = createSolanaTopPoolsLoader(call, clock);
    expect(await topPools(0)).toMatchObject({ ok: false, reason: "bad_response" });
    expect(await topPools(11)).toMatchObject({ ok: false, reason: "bad_response" });
    expect(calls).toHaveLength(0);

    const res = await topPools(2);
    expect(res.ok && res.value.pools).toHaveLength(1);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + TOP_POOLS_TTL_MS));
    expect((await topPools(2)).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });
});
