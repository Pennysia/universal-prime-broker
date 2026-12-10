import { describe, expect, it } from "vitest";
import {
  bucketOf,
  cgUrl,
  PLAN_PROFILES,
  planProfile,
  reportShare,
  SHOP_FRESH_MS,
  timeframeOf,
} from "./plan";

describe("plan profiles", () => {
  it.each([
    [
      "keyless",
      "https://api.coingecko.com/api/v3",
      "https://api.geckoterminal.com/api/v2",
      "",
      null,
      4,
      null,
      1,
      false,
      10,
      2,
      "Keyless · minute candles",
    ],
    [
      "demo",
      "https://api.coingecko.com/api/v3",
      "https://api.coingecko.com/api/v3",
      "/onchain",
      "x-cg-demo-api-key",
      80,
      300,
      30,
      false,
      50,
      7,
      "Demo · minute candles",
    ],
    [
      "analyst",
      "https://pro-api.coingecko.com/api/v3",
      "https://pro-api.coingecko.com/api/v3",
      "/onchain",
      "x-cg-pro-api-key",
      400,
      15_000,
      30,
      true,
      200,
      30,
      "Analyst · 1-second candles",
    ],
  ] as const)(
    "%s",
    (id, coins, onchain, prefix, header, perMinute, perDay, addrs, second, swaps, days, badge) => {
      const p = planProfile(id);
      expect(p.id).toBe(id);
      expect(p.baseUrls).toEqual({ coins, onchain });
      expect(p.onchainPrefix).toBe(prefix);
      expect(p.keyHeader).toBe(header);
      expect(p.budget).toEqual({ perMinute, perDay });
      expect(p.maxAddressesPerPriceCall).toBe(addrs);
      expect(p.secondCandles).toBe(second);
      expect(p.report).toEqual({ maxSwaps: swaps, days });
      expect(p.badge).toBe(badge);
    },
  );

  it("orders report methods pair before usd, second before minute, and only where allowed", () => {
    expect(PLAN_PROFILES.keyless.reportMethods).toEqual(["pair_1m", "usd_1m", "prior_trade"]);
    expect(PLAN_PROFILES.demo.reportMethods).toEqual(["pair_1m", "usd_1m", "prior_trade"]);
    expect(PLAN_PROFILES.analyst.reportMethods).toEqual([
      "pair_1s",
      "usd_1s",
      "pair_1m",
      "usd_1m",
      "prior_trade",
    ]);
    for (const p of Object.values(PLAN_PROFILES)) {
      const usesSecond = p.reportMethods.some((m) => timeframeOf(m) === "second");
      expect(usesSecond).toBe(p.secondCandles);
    }
  });

  it("is frozen", () => {
    expect(Object.isFrozen(PLAN_PROFILES.demo)).toBe(true);
    expect(Object.isFrozen(PLAN_PROFILES.demo.budget)).toBe(true);
    expect(Object.isFrozen(PLAN_PROFILES.demo.reportMethods)).toBe(true);
  });

  it("keeps Shop prices fresh 60 s keyless and 30 s with a key", () => {
    expect(SHOP_FRESH_MS).toEqual({ keyless: 60_000, demo: 30_000, analyst: 30_000 });
  });
});

describe("cgUrl", () => {
  const pools = "/networks/solana/tokens/So11111111111111111111111111111111111111112/pools";

  it("maps keyless on-chain paths to GeckoTerminal without the /onchain prefix", () => {
    expect(cgUrl(PLAN_PROFILES.keyless, "onchain", pools, { page: "1" }).href).toBe(
      `https://api.geckoterminal.com/api/v2${pools}?page=1`,
    );
  });

  it("keeps the /onchain prefix on keyed hosts", () => {
    expect(cgUrl(PLAN_PROFILES.demo, "onchain", pools).href).toBe(
      `https://api.coingecko.com/api/v3/onchain${pools}`,
    );
    expect(cgUrl(PLAN_PROFILES.analyst, "onchain", pools).href).toBe(
      `https://pro-api.coingecko.com/api/v3/onchain${pools}`,
    );
  });

  it("builds coin-host URLs and never puts a key in the query", () => {
    const url = cgUrl(PLAN_PROFILES.analyst, "coins", "/simple/token_price/solana", {
      vs_currencies: "usd",
    });
    expect(url.href).toBe(
      "https://pro-api.coingecko.com/api/v3/simple/token_price/solana?vs_currencies=usd",
    );
    expect(url.search).not.toMatch(/key/i);
    expect(() => cgUrl(PLAN_PROFILES.keyless, "coins", "ping")).toThrow(RangeError);
  });
});

describe("budget buckets", () => {
  it("counts keyless hosts apart and shares one bucket on keyed plans", () => {
    const k = PLAN_PROFILES.keyless;
    expect(bucketOf(k, "coins")).not.toBe(bucketOf(k, "onchain"));
    for (const p of [PLAN_PROFILES.demo, PLAN_PROFILES.analyst]) {
      expect(bucketOf(p, "coins")).toBe(bucketOf(p, "onchain"));
    }
  });

  it("gives the report class 75 % of a minute, at least one call", () => {
    expect(reportShare(4)).toBe(3);
    expect(reportShare(80)).toBe(60);
    expect(reportShare(400)).toBe(300);
    expect(reportShare(1)).toBe(1);
  });
});
