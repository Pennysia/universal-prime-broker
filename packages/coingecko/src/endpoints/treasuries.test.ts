import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createPublicTreasuriesLoader,
  PUBLIC_TREASURIES_TTL_MS,
  parsePublicTreasuries,
  publicTreasuriesRequest,
  type TreasuryCoin,
  type TreasuryEntity,
} from "./treasuries";

const CONSTRUCTED_TREASURY = {
  total_holdings: 1_250_000,
  total_value_usd: 225_000_000,
  market_cap_dominance: 0.26,
  companies: [
    {
      name: "Solana Treasury Corp",
      symbol: "NASDAQ:SOLT",
      country: "US",
      total_holdings: 750_000,
      total_entry_value_usd: 110_000_000,
      total_current_value_usd: 135_000_000,
      percentage_of_total_supply: 0.15,
    },
    {
      name: "Missing Metrics Ltd",
      symbol: null,
      country: "SG",
      total_holdings: null,
      total_entry_value_usd: null,
      total_current_value_usd: null,
      percentage_of_total_supply: null,
    },
  ],
};

describe("endpoints/treasuries", () => {
  it("parses public treasury holdings and preserves null for missing values", () => {
    const parsed = parsePublicTreasuries(
      "companies",
      "solana",
      CONSTRUCTED_TREASURY,
      unixMs(1_797_000_000_000),
    );
    expect(parsed).toEqual({
      entity: "companies",
      coinId: "solana",
      totalHoldings: 1_250_000,
      totalValueUsd: 225_000_000,
      marketCapDominancePct: 0.26,
      holders: [
        {
          name: "Solana Treasury Corp",
          symbol: "NASDAQ:SOLT",
          country: "US",
          totalHoldings: 750_000,
          entryValueUsd: 110_000_000,
          currentValueUsd: 135_000_000,
          pctOfTotalSupply: 0.15,
        },
        {
          name: "Missing Metrics Ltd",
          symbol: null,
          country: "SG",
          totalHoldings: null,
          entryValueUsd: null,
          currentValueUsd: null,
          pctOfTotalSupply: null,
        },
      ],
      observedAt: unixMs(1_797_000_000_000),
    });
    expect(parsePublicTreasuries("companies", "solana", {}, unixMs(1))).toBeNull();
  });

  it("caches per (entity, coinId) for 2 hours and rejects invalid entity/coinId", async () => {
    const req = publicTreasuriesRequest("governments", "bitcoin");
    expect(req.path).toBe("/governments/public_treasury/bitcoin");
    const { call, clock, calls } = harness("demo", {
      [routeOf("demo", req)]: { json: CONSTRUCTED_TREASURY },
    });
    const load = createPublicTreasuriesLoader(call, clock);

    expect(await load("invalid" as TreasuryEntity, "bitcoin")).toMatchObject({
      ok: false,
      reason: "not_found",
    });
    expect(await load("companies", "dogecoin" as TreasuryCoin)).toMatchObject({
      ok: false,
      reason: "not_found",
    });
    expect(calls).toHaveLength(0);

    const res = await load("governments", "bitcoin");
    expect(res.ok && res.value.holders).toHaveLength(2);
    expect((await load("governments", "bitcoin")).ok).toBe(true);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + PUBLIC_TREASURIES_TTL_MS));
    expect((await load("governments", "bitcoin")).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });
});
