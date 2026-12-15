import { mint, unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createNewPoolsLoader,
  NEW_POOLS_TTL_MS,
  newPoolsRequest,
  parseNewPools,
} from "./new-pools";

const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

const CONSTRUCTED_PAYLOAD = {
  data: [
    {
      id: `solana_${POOL}`,
      type: "pool",
      attributes: {
        address: POOL,
        name: "JUP / SOL",
        base_token_price_usd: "0.4525",
        reserve_in_usd: "125000.5",
        fdv_usd: "452500000",
        pool_created_at: "2026-12-15T12:00:00Z",
        volume_usd: { h24: "89000.25" },
        transactions: { h24: { buys: 42, sells: 19 } },
      },
      relationships: {
        base_token: { data: { id: `solana_${JUP}`, type: "token" } },
        dex: { data: { id: "raydium", type: "dex" } },
      },
    },
  ],
  included: [
    {
      id: `solana_${JUP}`,
      type: "token",
      attributes: { symbol: "JUP", name: "Jupiter" },
    },
  ],
};

describe("coingecko new-pools endpoint", () => {
  it("routes through the resolved Pro, Demo, or Keyless on-chain host", () => {
    const req = newPoolsRequest();
    expect(routeOf("analyst", req)).toBe(
      "GET https://pro-api.coingecko.com/api/v3/onchain/networks/solana/new_pools?include=base_token%2Cdex",
    );
    expect(routeOf("demo", req)).toBe(
      "GET https://api.coingecko.com/api/v3/onchain/networks/solana/new_pools?include=base_token%2Cdex",
    );
    expect(routeOf("keyless", req)).toBe(
      "GET https://api.geckoterminal.com/api/v2/networks/solana/new_pools?include=base_token%2Cdex",
    );
    expect(() => newPoolsRequest(0)).toThrow(RangeError);
  });

  it("parses new pools with included metadata and fails closed on invalid structure", () => {
    const parsed = parseNewPools(CONSTRUCTED_PAYLOAD);
    expect(parsed).toEqual([
      {
        mint: JUP,
        symbol: "JUP",
        name: "Jupiter",
        poolAddress: POOL,
        dex: "raydium",
        priceUsd: "0.4525",
        liquidityUsd: 125000.5,
        volume24hUsd: 89000.25,
        fdvUsd: 452500000,
        createdAt: unixMs(Date.parse("2026-12-15T12:00:00Z")),
        buys24h: 42,
        sells24h: 19,
      },
    ]);
    expect(parseNewPools({})).toBeNull();
    expect(parseNewPools(null)).toBeNull();
  });

  it("caches in memory for 60s with single-flight deduplication and never caches failures", async () => {
    const req = newPoolsRequest();
    let hits = 0;
    const h = harness("analyst", {
      [routeOf("analyst", req)]: () => {
        hits += 1;
        return hits === 1 ? { status: 503 } : { json: CONSTRUCTED_PAYLOAD };
      },
    });
    const load = createNewPoolsLoader(h.call, h.clock);

    expect(await load("interactive")).toMatchObject({ ok: false, reason: "unreachable" });
    const [a, b] = await Promise.all([load("interactive"), load("interactive")]);
    expect(a.ok && b.ok).toBe(true);
    expect(hits).toBe(2);

    h.clock.advance(NEW_POOLS_TTL_MS - 1);
    expect((await load("interactive")).ok).toBe(true);
    expect(hits).toBe(2);

    h.clock.advance(2);
    expect((await load("interactive")).ok).toBe(true);
    expect(hits).toBe(3);
    expect(NEW_POOLS_TTL_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
  });
});
