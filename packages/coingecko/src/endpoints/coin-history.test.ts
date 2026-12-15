import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  COIN_HISTORY_TTL_MS,
  coinHistoryRequest,
  createCoinHistoryLoader,
  isValidHistoryDate,
  parseCoinHistory,
} from "./coin-history";

const CONSTRUCTED_HISTORY = {
  id: "solana",
  symbol: "sol",
  name: "Solana",
  market_data: {
    current_price: { usd: 192.4, btc: 0.00195, eth: 0.055 },
    market_cap: { usd: 91_500_000_000 },
    total_volume: { usd: 4_800_000_000 },
  },
};

describe("endpoints/coin-history", () => {
  it("enforces strict dd-mm-yyyy calendar date validation", () => {
    expect(isValidHistoryDate("15-12-2026")).toBe(true);
    expect(isValidHistoryDate("29-02-2024")).toBe(true);
    expect(isValidHistoryDate("29-02-2025")).toBe(false);
    expect(isValidHistoryDate("31-04-2025")).toBe(false);
    expect(isValidHistoryDate("2026-12-15")).toBe(false);
    expect(isValidHistoryDate("5-12-2026")).toBe(false);
    expect(isValidHistoryDate("15-13-2026")).toBe(false);
    expect(isValidHistoryDate("01-01-1999")).toBe(false);
  });

  it("parses snapshot data and leaves absent market_data as null", () => {
    const full = parseCoinHistory(
      "solana",
      "15-12-2026",
      CONSTRUCTED_HISTORY,
      unixMs(1_797_000_000_000),
    );
    expect(full).toEqual({
      coinId: "solana",
      symbol: "SOL",
      name: "Solana",
      date: "15-12-2026",
      priceUsd: 192.4,
      priceBtc: 0.00195,
      priceEth: 0.055,
      marketCapUsd: 91_500_000_000,
      volume24hUsd: 4_800_000_000,
      observedAt: unixMs(1_797_000_000_000),
    });

    const emptyMd = parseCoinHistory(
      "solana",
      "01-01-2019",
      { id: "solana", symbol: "sol", name: "Solana" },
      unixMs(1),
    );
    expect(emptyMd).toMatchObject({
      priceUsd: null,
      marketCapUsd: null,
      volume24hUsd: null,
    });
    expect(parseCoinHistory("solana", "15-12-2026", {}, unixMs(1))).toBeNull();
  });

  it("rejects bad coinId or bad date without spending a call, and caches 6 hours", async () => {
    const req = coinHistoryRequest("solana", "15-12-2026");
    expect(req.path).toBe("/coins/solana/history");
    expect(req.query).toEqual({ date: "15-12-2026", localization: "false" });

    const { call, clock, calls } = harness("demo", {
      [routeOf("demo", req)]: { json: CONSTRUCTED_HISTORY },
    });
    const load = createCoinHistoryLoader(call, clock);

    expect(await load("bad id!", "15-12-2026")).toMatchObject({ ok: false, reason: "not_found" });
    expect(await load("solana", "2026-12-15")).toMatchObject({ ok: false, reason: "bad_response" });
    expect(await load("solana", "31-02-2026")).toMatchObject({ ok: false, reason: "bad_response" });
    expect(calls).toHaveLength(0);

    const res = await load("solana", "15-12-2026");
    expect(res.ok && res.value.priceUsd).toBe(192.4);
    expect((await load("solana", "15-12-2026")).ok).toBe(true);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + COIN_HISTORY_TTL_MS));
    expect((await load("solana", "15-12-2026")).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });
});
