import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createDerivativesUnderlyingsLoader,
  DERIVATIVES_UNDERLYINGS_TTL_MS,
  derivativesUnderlyingsRequest,
  parseDerivativesUnderlyings,
} from "./perps-underlyings";

const CONSTRUCTED_UNDERLYINGS = [
  {
    symbol: "sol",
    name: "Solana",
    coin_id: "solana",
    index_price_usd: 184.2,
    open_interest_usd: 3_400_000_000,
    volume_24h_usd: 11_200_000_000,
    avg_funding_rate: 0.011,
    basis: 0.04,
    number_of_contracts: 42,
    last_updated: "2026-12-15T12:00:00.000Z",
  },
  {
    symbol: "btc",
    name: "Bitcoin",
    coin_id: "bitcoin",
    index_price_usd: 98_500,
    open_interest_usd: 28_000_000_000,
    volume_24h_usd: 54_000_000_000,
    avg_funding_rate: 0.0085,
    basis: null,
    number_of_contracts: 95,
  },
];

describe("endpoints/perps-underlyings", () => {
  it("parses and sorts derivatives underlyings by open interest desc", () => {
    const parsed = parseDerivativesUnderlyings(CONSTRUCTED_UNDERLYINGS, unixMs(1_797_000_000_000));
    expect(parsed?.underlyings).toHaveLength(2);
    expect(parsed?.underlyings[0]).toMatchObject({
      symbol: "BTC",
      coinId: "bitcoin",
      openInterestUsd: 28_000_000_000,
      basisPct: null,
      contractsCount: 95,
    });
    expect(parsed?.underlyings[1]).toMatchObject({
      symbol: "SOL",
      indexPriceUsd: 184.2,
      avgFundingRatePct: 0.011,
      basisPct: 0.04,
    });
    expect(parseDerivativesUnderlyings({ bad: 1 }, unixMs(1))).toBeNull();
  });

  it("parses live CoinGecko /derivatives/underlyings schema (id, current_price, total_volume)", () => {
    const livePayload = [
      {
        id: "bitcoin",
        symbol: "btc",
        name: "Bitcoin",
        underlying_type: "coin",
        current_price: 43_944.74,
        open_interest: 34_265_308_828.27,
        funding_rate: 0.0024394,
        total_volume: 602_159_442_157.89,
      },
    ];
    const parsed = parseDerivativesUnderlyings(livePayload, unixMs(1_797_000_000_000));
    expect(parsed?.underlyings).toHaveLength(1);
    expect(parsed?.underlyings[0]).toMatchObject({
      symbol: "BTC",
      name: "Bitcoin",
      coinId: "bitcoin",
      indexPriceUsd: 43_944.74,
      openInterestUsd: 34_265_308_828.27,
      volume24hUsd: 602_159_442_157.89,
      avgFundingRatePct: 0.0024394,
    });
  });

  it("caches in memory for 5 minutes and never caches failures", async () => {
    const req = derivativesUnderlyingsRequest();
    expect(req.path).toBe("/derivatives/underlyings");
    let count = 0;
    const { call, clock } = harness("analyst", {
      [routeOf("analyst", req)]: () => {
        count += 1;
        return count === 1 ? { status: 503 } : { json: CONSTRUCTED_UNDERLYINGS };
      },
    });
    const load = createDerivativesUnderlyingsLoader(call, clock);

    expect(await load()).toMatchObject({ ok: false, reason: "unreachable" });
    expect((await load()).ok).toBe(true);
    expect((await load()).ok).toBe(true);
    expect(count).toBe(2);

    clock.set(unixMs(clock.now() + DERIVATIVES_UNDERLYINGS_TTL_MS));
    expect((await load()).ok).toBe(true);
    expect(count).toBe(3);
  });
});
