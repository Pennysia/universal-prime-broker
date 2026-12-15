import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { evaluatePoolWithIntel } from "./decision-log";
import { ScreenerRiskDrawer } from "./ScreenerRiskDrawer";
import { ScreenerTerminal } from "./ScreenerTerminal";
import {
  buildExecutionReality,
  type DeliverySummaryWire,
  fetchExecutionReality,
  type TokenDepthWire,
} from "./screener-execution";
import { SCREENER_PRESETS } from "./screener-presets";
import { buildScreenerApiUrl, type ScreenedPoolWire } from "./screener-types";
import {
  buildScreenerPageUrl,
  DEFAULT_VIEW_OPTIONS,
  parseScreenerUrlState,
  preparePoolRows,
  resolveFdvToReserve,
} from "./screener-view";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function makePool(overrides: Partial<ScreenedPoolWire> = {}): ScreenedPoolWire {
  return {
    poolAddress: "PoolAlpha1111111111111111111111111111111111",
    name: "SOL / USDC",
    dex: "orca",
    priceUsd: 185.4,
    change5mPct: 1.8,
    change1hPct: 5.5,
    change6hPct: 2.1,
    change24hPct: 7.4,
    volume1hUsd: 1_500_000,
    volume24hUsd: 12_000_000,
    reserveUsd: 3_000_000,
    fdvUsd: 90_000_000,
    marketCapUsd: 82_000_000,
    buys1h: 120,
    sells1h: 45,
    buys24h: 6800,
    sells24h: 3200,
    buyers24h: 3000,
    sellers24h: 1800,
    poolCreatedAt: "2024-01-01T00:00:00Z",
    baseTokenMint: SOL_MINT,
    quoteTokenMint: USDC_MINT,
    reviewedSymbol: "SOL",
    buyPressurePct: 68,
    turnoverRatio: 4,
    volAcceleration1h: 3,
    buyerSellerRatio: 1.67,
    fdvToReserve: 30,
    ageHours: 500,
    signals: [{ code: "buy_flow", label: "Buy flow", tone: "positive" }],
    ...overrides,
  };
}

describe("Execution-verified alpha screener presets, columns, and Execution Reality Check", () => {
  it("exposes 1h Surge, 5m Breakout, and Low-FDV Deep Liq quick presets with URL sync", () => {
    const byId = new Map(SCREENER_PRESETS.map((p) => [p.id, p]));
    const surge = byId.get("surge_1h");
    const breakout = byId.get("breakout_5m");
    const lowFdv = byId.get("low_fdv_deep_liq");
    expect(surge?.label).toBe("1h Surge");
    expect(breakout?.label).toBe("5m Breakout");
    expect(lowFdv?.label).toBe("Low-FDV Deep Liq");

    if (!surge || !breakout || !lowFdv) return;
    expect(buildScreenerApiUrl(surge.defaults)).toContain("buys24hMin=200");
    expect(buildScreenerApiUrl(surge.defaults)).toContain("sort=h1_trending");
    expect(buildScreenerApiUrl(breakout.defaults)).toContain("sort=m5_trending");
    expect(buildScreenerApiUrl(breakout.defaults)).toContain("buys24hMin=100");
    expect(buildScreenerApiUrl(lowFdv.defaults)).toContain("fdvMax=25000000");
    expect(buildScreenerApiUrl(lowFdv.defaults)).toContain("liqMin=100000");

    const parsed = parseScreenerUrlState("?preset=surge_1h&buys24hMin=350");
    expect(parsed.filters.preset).toBe("surge_1h");
    expect(parsed.filters.buys24hMin).toBe("350");
    expect(buildScreenerPageUrl("pools", parsed.filters)).toBe(
      "/explore?tab=markets&section=pools&preset=surge_1h&buys24hMin=350",
    );
  });

  it("renders new preset buttons and sortable 5m %, 1h Flow, FDV / Liq columns with zero inline styles", () => {
    const html = markup(<ScreenerTerminal initialPools={[makePool()]} />);
    for (const expected of [
      "1h Surge",
      "5m Breakout",
      "Low-FDV Deep Liq",
      "5m %",
      "1h Flow",
      "FDV / Liq",
      "120B / 45S",
      "30.0x",
    ]) {
      expect(html).toContain(expected);
    }
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("sorts client-side by change5m, flow1h, and fdvToLiq with nulls always last", () => {
    const p1 = makePool({
      poolAddress: "P1",
      baseTokenMint: "M1",
      change5mPct: 0.5,
      volume1hUsd: 200_000,
      fdvToReserve: 40,
    });
    const p2 = makePool({
      poolAddress: "P2",
      baseTokenMint: "M2",
      change5mPct: null,
      volume1hUsd: null,
      fdvToReserve: null,
      fdvUsd: null,
    });
    const p3 = makePool({
      poolAddress: "P3",
      baseTokenMint: "M3",
      change5mPct: 3.2,
      volume1hUsd: 900_000,
      fdvToReserve: 8.5,
    });
    const rows = [p1, p2, p3].map((pool) => ({
      pool,
      evaluation: evaluatePoolWithIntel(pool, null),
    }));

    expect(
      preparePoolRows(rows, { ...DEFAULT_VIEW_OPTIONS, sortKey: "change5m", sortDir: "desc" }).map(
        (r) => r.pool.poolAddress,
      ),
    ).toEqual(["P3", "P1", "P2"]);

    expect(
      preparePoolRows(rows, { ...DEFAULT_VIEW_OPTIONS, sortKey: "flow1h", sortDir: "desc" }).map(
        (r) => r.pool.poolAddress,
      ),
    ).toEqual(["P3", "P1", "P2"]);

    expect(
      preparePoolRows(rows, { ...DEFAULT_VIEW_OPTIONS, sortKey: "fdvToLiq", sortDir: "asc" }).map(
        (r) => r.pool.poolAddress,
      ),
    ).toEqual(["P3", "P1", "P2"]);

    expect(resolveFdvToReserve(p2)).toBeNull();
    const { fdvToReserve: _drop, ...zeroLiqPool } = makePool({ reserveUsd: 0 });
    expect(resolveFdvToReserve(zeroLiqPool)).toBeNull();
  });

  it("lazily fetches depth + delivery and fails closed when unquoted or venue has 0 fills", async () => {
    const depthPayload: TokenDepthWire = {
      mint: SOL_MINT,
      quoteMint: USDC_MINT,
      observedAt: 1_797_100_000_000,
      source: "providers",
      tiers: [
        { sizeUsd: 100, outRaw: "540000000", impactBps: 0, provider: "jupiter", available: true },
        {
          sizeUsd: 1_000,
          outRaw: "5390000000",
          impactBps: 14,
          provider: "jupiter",
          available: true,
        },
        {
          sizeUsd: 10_000,
          outRaw: "53500000000",
          impactBps: 88,
          provider: "jupiter",
          available: true,
        },
        { sizeUsd: 50_000, outRaw: null, impactBps: null, provider: null, available: false },
      ],
    };
    const deliveryPayload: DeliverySummaryWire = {
      sinceMs: null,
      global: {
        fillCount: 25,
        medianLandedVsQuotedBps: 2,
        p95LandedVsQuotedBps: -10,
        positiveSlippageRateBps: 6_000,
        beatQuoteRateBps: 8_400,
        positiveSlippageRate: 0.6,
        beatQuoteRate: 0.84,
      },
      providers: {
        jupiter: {
          fillCount: 18,
          medianLandedVsQuotedBps: 3,
          p95LandedVsQuotedBps: -8,
          positiveSlippageRateBps: 6_500,
          beatQuoteRateBps: 8_890,
          positiveSlippageRate: 0.65,
          beatQuoteRate: 0.889,
        },
      },
    };

    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("/depth")) {
        return new Response(JSON.stringify(depthPayload), { status: 200 });
      }
      if (url === "/api/v1/delivery") {
        return new Response(JSON.stringify(deliveryPayload), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const exec = await fetchExecutionReality(SOL_MINT, mockFetch);
    expect(requestedUrls).toEqual([`/api/v1/tokens/${SOL_MINT}/depth`, "/api/v1/delivery"]);
    expect(exec.impact1kBps).toBe(14);
    expect(exec.impact10kBps).toBe(88);
    expect(exec.winningProvider).toBe("jupiter");
    expect(exec.winningVenueName).toBe("Jupiter");
    expect(exec.depthReason).toBeNull();
    expect(exec.delivery).toEqual({
      fillCount: 18,
      beatQuoteRatePct: 88.9,
      medianLandedVsQuotedBps: 3,
    });

    // Render Execution Reality Check inside ScreenerRiskDrawer
    const html = markup(
      <ScreenerRiskDrawer
        mint={SOL_MINT}
        loading={false}
        intel={null}
        evaluation={evaluatePoolWithIntel(makePool(), null)}
        tradeHref="/t/SOL"
        initialExecution={exec}
      />,
    );
    for (const expected of [
      "Execution Reality Check",
      "14 bps",
      "88 bps",
      "Jupiter",
      "88.9% beat quote",
      "+3 bps median",
      "18 fills",
      "Trade on Pennysia",
      'href="/t/SOL"',
    ]) {
      expect(html).toContain(expected);
    }
    expect(html).not.toMatch(/ style\s*=/);

    // Fail-closed when unquoted across all spot venues
    const unquoted = buildExecutionReality(
      {
        ...depthPayload,
        tiers: depthPayload.tiers.map((t) => ({
          ...t,
          outRaw: null,
          impactBps: null,
          provider: null,
          available: false,
        })),
      },
      null,
      deliveryPayload,
      null,
    );
    expect(unquoted.impact1kBps).toBeNull();
    expect(unquoted.impact10kBps).toBeNull();
    expect(unquoted.winningProvider).toBeNull();
    expect(unquoted.depthReason).toBe("Unquoted across spot venues");
    expect(unquoted.delivery).toBeNull();
    expect(unquoted.deliveryReason).toBe("No winning venue quoted");

    const unquotedHtml = markup(
      <ScreenerRiskDrawer
        mint={SOL_MINT}
        loading={false}
        intel={null}
        evaluation={evaluatePoolWithIntel(makePool(), null)}
        tradeHref="/t/SOL"
        initialExecution={unquoted}
      />,
    );
    expect(unquotedHtml).toContain("Unquoted across spot venues");
    expect(unquotedHtml).toContain("No winning venue quoted");
    expect(unquotedHtml).not.toMatch(/ style\s*=/);
  });
});
