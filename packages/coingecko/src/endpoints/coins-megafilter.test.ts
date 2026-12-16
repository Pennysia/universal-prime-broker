import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  buildCoinsMegafilterRequest,
  COINS_MEGAFILTER_TTL_MS,
  coinsMegafilterRequest,
  createCoinsMegafilterLoader,
  parseCoinsMegafilter,
} from "./coins-megafilter";

const CONSTRUCTED_RESPONSE = [
  {
    id: "solana",
    symbol: "sol",
    name: "Solana",
    image: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
    current_price: 182.5,
    market_cap: 87_000_000_000,
    market_cap_rank: 5,
    fully_diluted_valuation: 105_000_000_000,
    total_volume: 4_100_000_000,
    price_change_percentage_1h_in_currency: 0.4,
    price_change_percentage_24h_in_currency: 5.2,
    price_change_percentage_7d_in_currency: null,
    circulating_supply: 476_000_000,
    total_supply: 580_000_000,
    ath: 263.83,
    ath_change_percentage: -30.8,
    last_updated: "2026-12-15T12:00:00.000Z",
  },
];

describe("endpoints/coins-megafilter", () => {
  it("serializes all supported filter parameters", () => {
    const req = coinsMegafilterRequest({
      category: "solana-ecosystem",
      marketCapUsdMin: 10_000_000,
      marketCapUsdMax: 500_000_000,
      volume24hUsdMin: 1_000_000,
      fdvUsdMin: 20_000_000,
      fdvUsdMax: 1_000_000_000,
      priceChange24hMin: -10,
      order: "volume_desc",
      page: 2,
      perPage: 25,
    });
    expect(req.host).toBe("coins");
    expect(req.path).toBe("/coins/megafilter");
    expect(req.query).toEqual({
      vs_currency: "usd",
      price_change_percentage: "1h,24h,7d",
      category: "solana-ecosystem",
      market_cap_usd_min: "10000000",
      market_cap_usd_max: "500000000",
      volume_usd_min: "1000000",
      fdv_usd_min: "20000000",
      fdv_usd_max: "1000000000",
      price_change_percentage_min: "-10",
      price_change_percentage_duration: "24h",
      order: "volume_desc",
      page: "2",
    });
  });

  it("rejects inverted bounds, invalid category, or out-of-range page without calling network", async () => {
    expect(buildCoinsMegafilterRequest({ category: "BAD SLUG!" })).toBeNull();
    expect(buildCoinsMegafilterRequest({ marketCapUsdMin: 500, marketCapUsdMax: 100 })).toBeNull();
    expect(buildCoinsMegafilterRequest({ fdvUsdMin: 500, fdvUsdMax: 100 })).toBeNull();
    expect(buildCoinsMegafilterRequest({ page: 0 })).toBeNull();

    const { call, clock, calls } = harness("analyst", {});
    const load = createCoinsMegafilterLoader(call, clock);
    expect(await load({ marketCapUsdMin: -1 })).toMatchObject({
      ok: false,
      reason: "bad_response",
    });
    expect(calls).toHaveLength(0);
  });

  it("parses coins while keeping missing fields null", () => {
    const parsed = parseCoinsMegafilter({ data: CONSTRUCTED_RESPONSE }, unixMs(1_797_000_000_000));
    expect(parsed?.coins).toHaveLength(1);
    expect(parsed?.coins[0]).toMatchObject({
      id: "solana",
      symbol: "SOL",
      priceUsd: 182.5,
      marketCapRank: 5,
      change7dPct: null,
    });
    expect(parseCoinsMegafilter({ nope: true }, unixMs(1))).toBeNull();
  });

  it("caches per filter key for 5 minutes and deduplicates in-flight calls", async () => {
    const params = { category: "solana-ecosystem", order: "volume_desc" as const };
    const req = coinsMegafilterRequest(params);
    const { call, clock, calls } = harness("analyst", {
      [routeOf("analyst", req)]: { json: CONSTRUCTED_RESPONSE },
    });
    const load = createCoinsMegafilterLoader(call, clock);

    const [a, b] = await Promise.all([load(params), load(params)]);
    expect(a.ok && a.value.coins).toHaveLength(1);
    expect(b.ok && b.value.coins).toHaveLength(1);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + COINS_MEGAFILTER_TTL_MS));
    expect((await load(params)).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("slices returned coins when perPage is smaller than the page size", async () => {
    const twoCoins = [
      ...CONSTRUCTED_RESPONSE,
      { ...CONSTRUCTED_RESPONSE[0], id: "jupiter-exchange-solana", symbol: "jup", name: "Jupiter" },
    ];
    const req = coinsMegafilterRequest({ category: "solana-ecosystem", order: "volume_desc" });
    const { call, clock } = harness("analyst", {
      [routeOf("analyst", req)]: { json: twoCoins },
    });
    const load = createCoinsMegafilterLoader(call, clock);
    const res = await load({ category: "solana-ecosystem", order: "volume_desc", perPage: 1 });
    expect(res.ok && res.value.coins).toHaveLength(1);
    expect(res.ok && res.value.coins[0]?.id).toBe("solana");
  });
});
