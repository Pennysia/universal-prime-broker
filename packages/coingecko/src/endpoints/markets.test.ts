import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import { createMarketsLoader, MARKETS_TTL_MS, marketsRequest, parseMarkets } from "./markets";

const SAMPLE = [
  {
    id: "solana",
    current_price: 152.4,
    price_change_percentage_1h_in_currency: 0.45,
    price_change_percentage_24h_in_currency: -2.1,
    price_change_percentage_24h: -2.0,
    price_change_percentage_7d_in_currency: 8.75,
    market_cap: 72_000_000_000,
    total_volume: 3_400_000_000,
    high_24h: 158.0,
    low_24h: 149.2,
    sparkline_in_7d: { price: [140.1, 145.2, 152.4] },
    last_updated: "2026-12-11T12:00:00.000Z",
  },
  {
    id: "usd-coin",
    current_price: 1.0,
    price_change_percentage_1h_in_currency: null,
    price_change_percentage_24h: 0.01,
    price_change_percentage_7d_in_currency: 0,
    market_cap: 40_000_000_000,
    total_volume: 5_000_000_000,
    high_24h: 1.001,
    low_24h: 0.999,
    sparkline_in_7d: { price: [1.0] }, // too short (< 2) -> null
    last_updated: "not-a-date",
  },
];

describe("parseMarkets", () => {
  it("parses valid items and falls back to price_change_percentage_24h when _in_currency is missing", () => {
    const parsed = parseMarkets(SAMPLE);
    expect(parsed).not.toBeNull();
    expect(parsed?.get("solana")).toEqual({
      id: "solana",
      priceUsd: 152.4,
      change1hPct: 0.45,
      change24hPct: -2.1,
      change7dPct: 8.75,
      marketCapUsd: 72_000_000_000,
      volume24hUsd: 3_400_000_000,
      high24hUsd: 158.0,
      low24hUsd: 149.2,
      sparkline7d: [140.1, 145.2, 152.4],
      observedAt: unixMs(Date.parse("2026-12-11T12:00:00.000Z")),
    });
    expect(parsed?.get("usd-coin")).toEqual({
      id: "usd-coin",
      priceUsd: 1.0,
      change1hPct: null,
      change24hPct: 0.01,
      change7dPct: 0,
      marketCapUsd: 40_000_000_000,
      volume24hUsd: 5_000_000_000,
      high24hUsd: 1.001,
      low24hUsd: 0.999,
      sparkline7d: null,
      observedAt: null,
    });
  });

  it("maps missing, zero/negative price, or bad sparkline fields to null (never 0)", () => {
    const parsed = parseMarkets([
      {
        id: "bonk",
        current_price: 0,
        price_change_percentage_1h_in_currency: Number.NaN,
        price_change_percentage_24h_in_currency: "1.2",
        market_cap: -5,
        total_volume: null,
        high_24h: -1,
        low_24h: 0,
        sparkline_in_7d: { price: [1.0, 0, 2.0] },
      },
      { notAnId: 123 },
      null,
    ]);
    expect(parsed?.size).toBe(1);
    expect(parsed?.get("bonk")).toEqual({
      id: "bonk",
      priceUsd: null,
      change1hPct: null,
      change24hPct: null,
      change7dPct: null,
      marketCapUsd: null,
      volume24hUsd: null,
      high24hUsd: null,
      low24hUsd: null,
      sparkline7d: null,
      observedAt: null,
    });
  });

  it("returns null for non-array JSON", () => {
    expect(parseMarkets(null)).toBeNull();
    expect(parseMarkets({})).toBeNull();
    expect(parseMarkets("[]")).toBeNull();
  });
});

describe("createMarketsLoader", () => {
  const ids = ["usd-coin", "solana", "solana"];
  const route = routeOf("keyless", marketsRequest(ids));

  it("sorts and deduplicates ids, caches for MARKETS_TTL_MS, and shares in-flight requests", async () => {
    expect(route).toBe(
      "GET https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=solana%2Cusd-coin&sparkline=true&price_change_percentage=1h%2C24h%2C7d&per_page=2&page=1",
    );
    const h = harness("keyless", { [route]: { json: SAMPLE } });
    const load = createMarketsLoader(h.call, h.clock);

    const [a, b] = await Promise.all([
      load(ids, "interactive"),
      load(["solana", "usd-coin"], "interactive"),
    ]);
    expect(a.ok && a.value.size).toBe(2);
    expect(b.ok && b.value.size).toBe(2);
    expect(h.calls).toHaveLength(1);

    h.clock.advance(MARKETS_TTL_MS - 1);
    const cached = await load(["solana", "usd-coin"], "interactive");
    expect(cached.ok && cached.value.get("solana")?.priceUsd).toBe(152.4);
    expect(h.calls).toHaveLength(1);

    h.clock.advance(1);
    await load(["solana", "usd-coin"], "interactive");
    expect(h.calls).toHaveLength(2);
  });

  it("never caches failures or bad responses, and skips HTTP for empty id lists", async () => {
    let fail = true;
    const h = harness("keyless", {
      [route]: () => (fail ? { status: 503 } : { json: SAMPLE }),
    });
    const load = createMarketsLoader(h.call, h.clock);

    expect(await load([], "interactive")).toEqual({ ok: true, value: new Map() });
    expect(h.calls).toHaveLength(0);

    expect(await load(ids, "interactive")).toMatchObject({ ok: false, reason: "unreachable" });
    fail = false;
    const recovered = await load(ids, "interactive");
    expect(recovered.ok && recovered.value.size).toBe(2);
    expect(h.calls).toHaveLength(2);
  });

  it("returns bad_response when CoinGecko answers with non-array JSON", async () => {
    const h = harness("keyless", { [route]: { json: { error: "weird" } } });
    const load = createMarketsLoader(h.call, h.clock);
    expect(await load(ids, "interactive")).toEqual({
      ok: false,
      reason: "bad_response",
      retryAt: null,
    });
  });
});
