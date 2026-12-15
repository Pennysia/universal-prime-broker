import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall } from "../call";
import { createSupplyBreakdownLoader, parseSupplyBreakdown } from "./supply-breakdown";

const NOW = unixMs(1_797_300_000_000);

describe("CoinGecko supply_breakdown endpoint", () => {
  it("parses supply_data and non_circulating_wallets and computes missing wallet pct", () => {
    const parsed = parseSupplyBreakdown(
      {
        id: "orca",
        symbol: "orca",
        name: "Orca",
        supply_data: {
          total_supply: 75_000_000,
          circulating_supply: 60_000_000,
          outstanding_supply: null,
          non_circulating_supply: 15_000_000,
          last_updated: "2026-12-15T16:57:50.000Z",
        },
        non_circulating_wallets: [
          {
            address: "orcaTreasury1111111111111111111111111111111",
            label: "Treasury",
            blockchain: "Solana",
            balance: 15_000_000,
          },
          { label: "missing-address-dropped" },
        ],
      },
      "orca",
      NOW,
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.symbol).toBe("ORCA");
    expect(parsed?.circulatingSupply).toBe(60_000_000);
    expect(parsed?.nonCirculatingSupply).toBe(15_000_000);
    expect(parsed?.wallets).toHaveLength(1);
    expect(parsed?.wallets[0]?.pctOfTotal).toBeCloseTo(20, 5);
  });

  it("caches valid responses, rejects invalid coin ids, and fails closed on bad payload", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    const call: CgCall = async (req) => {
      calls += 1;
      if (req.path.includes("bad-shape")) return { ok: true, json: { nope: true }, fetchedAt: NOW };
      return {
        ok: true,
        fetchedAt: NOW,
        json: {
          id: "jupiter-exchange-solana",
          symbol: "jup",
          name: "Jupiter",
          supply_data: {
            total_supply: 6_861_485_412,
            circulating_supply: 3_319_369_204,
            outstanding_supply: 3_828_785_412,
            non_circulating_supply: null,
            last_updated: "2026-12-15T16:57:10.000Z",
          },
          non_circulating_wallets: [],
        },
      };
    };

    const load = createSupplyBreakdownLoader(call, clock);
    const badId = await load("../invalid");
    expect(badId.ok).toBe(false);
    expect(calls).toBe(0);

    const first = await load("jupiter-exchange-solana");
    const second = await load("jupiter-exchange-solana");
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(calls).toBe(1);

    const badPayload = await load("bad-shape");
    expect(badPayload).toEqual({ ok: false, reason: "bad_response", retryAt: null });
  });
});
