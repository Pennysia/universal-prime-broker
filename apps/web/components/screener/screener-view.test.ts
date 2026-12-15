import type { ScreenerEvaluation } from "@upb/core/screener-score";
import { describe, expect, it } from "vitest";
import type { ScreenedPoolWire } from "./screener-types";
import {
  buildScreenerPageUrl,
  DEFAULT_VIEW_OPTIONS,
  formatUpdatedAgo,
  isStablePair,
  nextSortState,
  parseScreenerUrlState,
  preparePoolRows,
} from "./screener-view";

function makePool(partial: Partial<ScreenedPoolWire>): ScreenedPoolWire {
  return {
    poolAddress: "Pool111111111111111111111111111111111111111",
    name: "SOL / USDC",
    dex: "orca",
    priceUsd: 180,
    change5mPct: 0.2,
    change1hPct: 1.5,
    change6hPct: 2.0,
    change24hPct: 4.5,
    volume24hUsd: 10_000_000,
    reserveUsd: 5_000_000,
    fdvUsd: 80_000_000_000,
    marketCapUsd: 80_000_000_000,
    buys24h: 600,
    sells24h: 400,
    buyers24h: 300,
    sellers24h: 200,
    poolCreatedAt: "2024-01-01T00:00:00Z",
    baseTokenMint: "So11111111111111111111111111111111111111112",
    quoteTokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    reviewedSymbol: "SOL",
    buyPressurePct: 60,
    turnoverRatio: 2,
    ageHours: 500,
    signals: [],
    ...partial,
  };
}

function makeEval(score: number, verdict: ScreenerEvaluation["verdict"]): ScreenerEvaluation {
  return {
    modelLabel: "Pennysia Screener Model",
    assetProfile: "reviewed",
    score,
    verdict,
    hardGateFailed: verdict === "avoid",
    gates: [],
    firedRules: [],
    breakdown: { liquidity: 25, activity: 20, flow: 20, maturity: 15 },
    summary: "test",
  };
}

describe("screener view helpers (dedupe, stables, sorting, URL sync)", () => {
  it("deduplicates repeated base tokens while tracking extra pool count, hides stables, and filters actionable", () => {
    const rows = [
      {
        pool: makePool({ poolAddress: "P1", name: "SOL / USDC", dex: "orca" }),
        evaluation: makeEval(88, "actionable"),
      },
      {
        pool: makePool({ poolAddress: "P2", name: "SOL / USDC", dex: "meteora" }),
        evaluation: makeEval(85, "actionable"),
      },
      {
        pool: makePool({
          poolAddress: "P3",
          name: "USDT / USDC",
          baseTokenMint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
          reviewedSymbol: "USDT",
        }),
        evaluation: makeEval(82, "actionable"),
      },
      {
        pool: makePool({
          poolAddress: "P4",
          name: "MEME / SOL",
          baseTokenMint: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
          reviewedSymbol: null,
          buyPressurePct: null,
        }),
        evaluation: makeEval(55, "watch"),
      },
    ];

    expect(isStablePair("USDT / USDC")).toBe(true);
    expect(isStablePair("PYUSD / USDC")).toBe(true);
    expect(isStablePair("SOL / USDC")).toBe(false);

    const deduped = preparePoolRows(rows, DEFAULT_VIEW_OPTIONS);
    expect(deduped.map((r) => r.pool.poolAddress)).toEqual(["P1", "P3", "P4"]);
    expect(deduped[0]?.extraPools).toBe(1);

    const noStablesActionable = preparePoolRows(rows, {
      ...DEFAULT_VIEW_OPTIONS,
      hideStables: true,
      actionableOnly: true,
    });
    expect(noStablesActionable.map((r) => r.pool.poolAddress)).toEqual(["P1"]);
  });

  it("sorts client-side by any metric with nulls always last and cycles desc -> asc -> default", () => {
    const rows = [
      {
        pool: makePool({ poolAddress: "P1", baseTokenMint: "M1", buyPressurePct: 45 }),
        evaluation: makeEval(70, "actionable"),
      },
      {
        pool: makePool({ poolAddress: "P2", baseTokenMint: "M2", buyPressurePct: null }),
        evaluation: makeEval(90, "actionable"),
      },
      {
        pool: makePool({ poolAddress: "P3", baseTokenMint: "M3", buyPressurePct: 72 }),
        evaluation: makeEval(60, "watch"),
      },
    ];

    const byFlowDesc = preparePoolRows(rows, {
      ...DEFAULT_VIEW_OPTIONS,
      sortKey: "buyFlow",
      sortDir: "desc",
    });
    expect(byFlowDesc.map((r) => r.pool.poolAddress)).toEqual(["P3", "P1", "P2"]);

    const byFlowAsc = preparePoolRows(rows, {
      ...DEFAULT_VIEW_OPTIONS,
      sortKey: "buyFlow",
      sortDir: "asc",
    });
    expect(byFlowAsc.map((r) => r.pool.poolAddress)).toEqual(["P1", "P3", "P2"]);

    expect(nextSortState("default", "desc", "score")).toEqual({
      sortKey: "score",
      sortDir: "desc",
    });
    expect(nextSortState("score", "desc", "score")).toEqual({ sortKey: "score", sortDir: "asc" });
    expect(nextSortState("score", "asc", "score")).toEqual({ sortKey: "default", sortDir: "desc" });
  });

  it("round-trips shareable URL filters and formats relative updated timestamps", () => {
    const parsed = parseScreenerUrlState("?tab=pools&preset=trending_1h&quote=sol&social=1&page=3");
    expect(parsed.mode).toBe("pools");
    expect(parsed.filters.preset).toBe("trending_1h");
    expect(parsed.filters.sort).toBe("h1_trending");
    expect(parsed.filters.quote).toBe("sol");
    expect(parsed.filters.hasSocial).toBe(true);
    expect(parsed.filters.page).toBe(3);

    const url = buildScreenerPageUrl("pools", parsed.filters);
    expect(url).toBe(
      "/explore?tab=markets&section=pools&preset=trending_1h&quote=sol&social=1&page=3",
    );
    expect(parseScreenerUrlState("?tab=tokens").mode).toBe("pools");
    expect(parseScreenerUrlState("?tab=coins").mode).toBe("pools");
    expect(parseScreenerUrlState("?tab=markets&section=pools&view=top").mode).toBe("top");
    expect(parseScreenerUrlState("?tab=markets&section=pools&view=log").mode).toBe("log");
    expect(parseScreenerUrlState("?tab=log").mode).toBe("log");

    const now = 1_797_000_000_000;
    expect(formatUpdatedAgo(now - 5_000, now)).toBe("just now");
    expect(formatUpdatedAgo(now - 42_000, now)).toBe("42s ago");
    expect(formatUpdatedAgo(now - 180_000, now)).toBe("3m ago");
  });
});
