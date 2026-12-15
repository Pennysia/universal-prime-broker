import type { UnixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { markup } from "../../../lib/ui/testing";
import { MultiRangeChart } from "./MultiRangeChart";
import { buildScopedChartUrl, type ScopedTokenChartResponse } from "./MultiRangeChartScope";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const NOW = 1_797_000_000_000 as UnixMs;
const INLINE_ATTR = ["sty", "le="].join("");

const ALL_POOLS_DATA: ScopedTokenChartResponse = {
  mint: SOL_MINT,
  range: "1D",
  poolAddress: null,
  candles: [
    { t: NOW - 3_600_000, o: 150, h: 153, l: 149, c: 152, v: 900_000 },
    { t: NOW, o: 152, h: 155, l: 151, c: 154, v: 1_200_000 },
  ],
  source: "geckoterminal",
  observedAt: NOW,
  reason: null,
  scope: "all-pools",
  requestedScope: "all-pools",
  scopeFallbackReason: null,
};

const FALLBACK_DATA: ScopedTokenChartResponse = {
  ...ALL_POOLS_DATA,
  poolAddress: POOL,
  scope: "pool",
  requestedScope: "all-pools",
  scopeFallbackReason: "plan_error",
};

describe("MultiRangeChart automatic All Pools scope", () => {
  it("constructs chart API URLs with optional scope=all-pools", () => {
    expect(buildScopedChartUrl(SOL_MINT, "1D", "pool")).toBe(
      `/api/v1/tokens/${SOL_MINT}/chart?range=1D`,
    );
    expect(buildScopedChartUrl(SOL_MINT, "1W", "all-pools")).toBe(
      `/api/v1/tokens/${SOL_MINT}/chart?range=1W&scope=all-pools`,
    );
  });

  it("omits the Pool / All Pools toggle and fallback badge from the toolbar across engines", () => {
    const pennysiaHtml = markup(
      <MultiRangeChart
        mint={SOL_MINT}
        symbol="SOL"
        initialData={ALL_POOLS_DATA}
        initialEvents={[]}
        initialSmartMoneyEntryUsd={null}
      />,
    );
    expect(pennysiaHtml).not.toContain(">Pool<");
    expect(pennysiaHtml).not.toContain(">All Pools<");
    expect(pennysiaHtml).not.toContain("Pool fallback");
    expect(pennysiaHtml).not.toContain(INLINE_ATTR);

    const tvHtml = markup(
      <MultiRangeChart
        mint={SOL_MINT}
        symbol="SOL"
        defaultEngine="tradingview"
        initialData={ALL_POOLS_DATA}
        initialEvents={[]}
        initialSmartMoneyEntryUsd={null}
      />,
    );
    expect(tvHtml).not.toContain(">All Pools<");
  });

  it("silently falls back to the primary pool without showing a fallback badge", () => {
    const html = markup(
      <MultiRangeChart
        mint={SOL_MINT}
        symbol="SOL"
        initialData={FALLBACK_DATA}
        initialEvents={[]}
        initialSmartMoneyEntryUsd={null}
      />,
    );
    expect(html).not.toContain("Pool fallback");
    expect(html).not.toContain("plan_error");
    expect(html).not.toContain(">All Pools<");
    expect(html).not.toContain(INLINE_ATTR);
  });
});
