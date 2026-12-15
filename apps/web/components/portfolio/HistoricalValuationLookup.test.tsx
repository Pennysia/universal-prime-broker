import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { enrichTokens } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import type { PortfolioHolding } from "../pages/portfolio-math";
import { HistoricalValuationLookup } from "./HistoricalValuationLookup";
import {
  computeHistoricalPosition,
  fetchHistoricalSnapshot,
  formatSignedDelta,
  type HistoricalSnapshotWire,
  isFutureIsoDate,
  isoDateDaysAgo,
  isoToDdMmYyyy,
} from "./HistoricalValuationLookup.helpers";

const NOW_MS = Date.UTC(2026, 11, 15, 12, 0, 0);

const SOL_TOKEN = enrichTokens(REVIEWED_TOKENS, [
  {
    mint: "So11111111111111111111111111111111111111112",
    priceUsd: 200,
    change1hPct: 0.4,
    change24hPct: 4.5,
    change7dPct: 12,
    marketCapUsd: 95_000_000_000,
    volume24hUsd: 4_000_000_000,
    high24hUsd: 205,
    low24hUsd: 190,
    liquidityUsd: 400_000_000,
    buySharePct: 58,
    sparkline7d: [180, 190, 195, 200],
    observedAt: NOW_MS,
  },
]).find((t) => t.symbol === "SOL");

if (!SOL_TOKEN) throw new Error("expected SOL token");

const SOL_HOLDING: PortfolioHolding = {
  token: SOL_TOKEN,
  raw: 20_000_000_000n, // 20 SOL (9 decimals)
  balanceText: "20 SOL",
  valueUsd: 4_000,
  sharePct: 100,
};

const SNAPSHOT_OK: HistoricalSnapshotWire = {
  coinId: "solana",
  symbol: "SOL",
  date: "15-11-2026",
  priceUsd: 150,
  marketCapUsd: 72_000_000_000,
  volume24hUsd: 3_200_000_000,
  source: "coingecko",
  observedAt: NOW_MS,
  reason: null,
};

const SNAPSHOT_MISSING: HistoricalSnapshotWire = {
  coinId: "solana",
  symbol: "SOL",
  date: "01-01-2019",
  priceUsd: null,
  marketCapUsd: null,
  volume24hUsd: null,
  source: "coingecko",
  observedAt: null,
  reason: "no_snapshot_data",
};

describe("HistoricalValuationLookup helpers and widget", () => {
  it("validates and converts ISO calendar dates to dd-mm-yyyy and rejects future/invalid dates", () => {
    expect(isoToDdMmYyyy("2026-11-15")).toBe("15-11-2026");
    expect(isoToDdMmYyyy("2024-02-29")).toBe("29-02-2024");
    expect(isoToDdMmYyyy("2025-02-29")).toBeNull();
    expect(isoToDdMmYyyy("1999-01-01")).toBeNull();
    expect(isoToDdMmYyyy("15-11-2026")).toBeNull();

    expect(isFutureIsoDate("2026-12-15", NOW_MS)).toBe(false);
    expect(isFutureIsoDate("2026-12-16", NOW_MS)).toBe(true);
    expect(isoDateDaysAgo(NOW_MS, 30)).toBe("2026-11-15");
  });

  it("computes bigint-safe implied historical position valuation and fails closed on missing prices", () => {
    const pos = computeHistoricalPosition(SOL_HOLDING, 150);
    expect(pos.historicalValueUsd).toBeCloseTo(3_000, 6);
    expect(pos.currentValueUsd).toBe(4_000);
    expect(pos.deltaUsd).toBeCloseTo(1_000, 6);
    expect(pos.deltaPct).toBeCloseTo(33.3333, 3);
    expect(formatSignedDelta(pos.deltaUsd, pos.deltaPct)).toBe("+$1,000.00 (+33.3%)");

    // Missing historical price fails closed to null, never 0
    const missingPrice = computeHistoricalPosition(SOL_HOLDING, null);
    expect(missingPrice).toEqual({
      historicalValueUsd: null,
      currentValueUsd: 4_000,
      deltaUsd: null,
      deltaPct: null,
    });
    expect(formatSignedDelta(null, null)).toBe("—");
  });

  it("queries /api/v1/tokens/:key/history?date=dd-mm-yyyy and handles 400/500 errors", async () => {
    let seenUrl = "";
    const ok = await fetchHistoricalSnapshot("SOL", "15-11-2026", async (input) => {
      seenUrl = String(input);
      return new Response(JSON.stringify(SNAPSHOT_OK), { status: 200 });
    });
    expect(seenUrl).toBe("/api/v1/tokens/SOL/history?date=15-11-2026");
    expect(ok).toEqual({ ok: true, data: SNAPSHOT_OK });

    const bad = await fetchHistoricalSnapshot("SOL", "99-99-2026", async () => {
      return new Response(JSON.stringify({ error: { code: "bad_request" } }), { status: 400 });
    });
    expect(bad).toEqual({ ok: false, message: "Enter a valid past calendar date." });
  });

  it("renders historical valuation with held position delta and zero inline styles", () => {
    const html = markup(
      <HistoricalValuationLookup
        holdings={[SOL_HOLDING]}
        nowMs={NOW_MS}
        initialSnapshot={SNAPSHOT_OK}
      />,
    );
    expect(html).toContain("Historical Date Valuation");
    expect(html).toContain("Your holdings");
    expect(html).toContain("Reviewed catalog");
    expect(html).toContain("SOL · 15-11-2026");
    expect(html).toContain("$150.00");
    expect(html).toContain("$72.0B");
    expect(html).toContain("$3.20B");
    expect(html).toContain("20 SOL");
    expect(html).toContain("$3,000.00");
    expect(html).toContain("$4,000.00");
    expect(html).toContain("+$1,000.00 (+33.3%)");
    expect(html).toContain("Source: CoinGecko API");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("fails closed to dashes with reason when historical snapshot is absent, and works with no holdings", () => {
    const missingHtml = markup(
      <HistoricalValuationLookup
        holdings={[SOL_HOLDING]}
        nowMs={NOW_MS}
        initialSnapshot={SNAPSHOT_MISSING}
      />,
    );
    expect(missingHtml).toContain(
      "No historical price snapshot available for this token on that date.",
    );
    expect(missingHtml).toContain("—");
    expect(missingHtml).not.toMatch(/ style\s*=/);

    const catalogOnlyHtml = markup(<HistoricalValuationLookup holdings={[]} nowMs={NOW_MS} />);
    expect(catalogOnlyHtml).toContain("Reviewed catalog");
    expect(catalogOnlyHtml).not.toContain("Your holdings");
    expect(catalogOnlyHtml).not.toMatch(/ style\s*=/);
  });
});
