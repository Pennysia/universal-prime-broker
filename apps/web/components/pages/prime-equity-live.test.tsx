import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import type { LivePriceStreamSnapshot } from "../../lib/market/useLivePriceStream";
import { markup } from "../../lib/ui/testing";
import { type PrimeAccountBannerWire, PrimeEquityBanner } from "./PrimeEquityBanner";
import { computeLivePrimeEquity } from "./prime-equity-live";

const WALLET = testKeypair(81).wallet;
const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const SAMPLE_PRIME: PrimeAccountBannerWire = {
  wallet: WALLET,
  observedAt: 1_760_000_000_000,
  spot: {
    ok: true,
    totalUsd: "1300.00",
    holdingCount: 2,
    holdings: [
      {
        mint: SOL_MINT,
        symbol: "SOL",
        decimals: 9,
        raw: "5000000000", // 5 SOL
        priceUsd: 160,
        valueUsd: 800,
      },
      {
        mint: USDC_MINT,
        symbol: "USDC",
        decimals: 6,
        raw: "500000000", // 500 USDC
        priceUsd: 1,
        valueUsd: 500,
      },
    ],
  },
  perps: {
    ok: true,
    totalCollateralUsd: "400.00",
    totalUnrealizedPnlUsd: "50.00",
    positionCount: 1,
  },
  unified: {
    totalEquityUsd: "1750.00",
  },
  capabilities: {
    spotSourcesEnabled: 40,
    spotSourcesTotal: 43,
    perpsVenuesTotal: 10,
    intentSolversCount: 6,
    sponsorship: { mode: "privy", enabled: true },
  },
};

describe("computeLivePrimeEquity exact bigint valuation and fail-closed fallback", () => {
  it("updates spot and unified equity in exact bigint E18 when all held mints have fresh live ticks", () => {
    const liveStream: LivePriceStreamSnapshot = {
      status: "live",
      ticks: {
        [SOL_MINT]: { priceUsd: 180, observedAt: 1_760_000_010_000, reason: null, direction: "up" },
        [USDC_MINT]: {
          priceUsd: 1,
          observedAt: 1_760_000_010_000,
          reason: null,
          direction: "flat",
        },
      },
      lastHeartbeatAt: 1_760_000_010_000,
      lastErrorReason: null,
    };

    const result = computeLivePrimeEquity(SAMPLE_PRIME, liveStream);
    expect(result.isLive).toBe(true);
    // 5 SOL * $180 + 500 USDC * $1 = $1400
    expect(result.spotTotalUsd).toBe("1400");
    // $1400 spot + $400 collateral + $50 uPnL = $1850
    expect(result.unifiedTotalEquityUsd).toBe("1850");
    expect(result.direction).toBe("up");
  });

  it("fails closed to initial snapshot when any holding tick is null, missing, or stale", () => {
    const partialNull: LivePriceStreamSnapshot = {
      status: "live",
      ticks: {
        [SOL_MINT]: { priceUsd: 180, observedAt: 1_760_000_010_000, reason: null, direction: "up" },
        [USDC_MINT]: {
          priceUsd: null,
          observedAt: null,
          reason: "price_unavailable",
          direction: "flat",
        },
      },
      lastHeartbeatAt: 1_760_000_010_000,
      lastErrorReason: null,
    };
    expect(computeLivePrimeEquity(SAMPLE_PRIME, partialNull)).toEqual({
      isLive: false,
      spotTotalUsd: "1300.00",
      unifiedTotalEquityUsd: "1750.00",
      direction: "flat",
    });

    const staleStream: LivePriceStreamSnapshot = {
      status: "stale",
      ticks: {
        [SOL_MINT]: {
          priceUsd: null,
          observedAt: null,
          reason: "stream_disconnected",
          direction: "flat",
        },
      },
      lastHeartbeatAt: null,
      lastErrorReason: "stream_disconnected",
    };
    expect(computeLivePrimeEquity(SAMPLE_PRIME, staleStream).isLive).toBe(false);
    expect(computeLivePrimeEquity(SAMPLE_PRIME, staleStream).unifiedTotalEquityUsd).toBe("1750.00");
  });
});

describe("PrimeEquityBanner live SSE markup", () => {
  it("renders live revalued equity with Live pill when streaming and Reconnecting on disconnect without inline styles", () => {
    const liveStream: LivePriceStreamSnapshot = {
      status: "live",
      ticks: {
        [SOL_MINT]: { priceUsd: 180, observedAt: 1_760_000_010_000, reason: null, direction: "up" },
        [USDC_MINT]: {
          priceUsd: 1,
          observedAt: 1_760_000_010_000,
          reason: null,
          direction: "flat",
        },
      },
      lastHeartbeatAt: 1_760_000_010_000,
      lastErrorReason: null,
    };

    const liveHtml = markup(
      <PrimeEquityBanner
        wallet={WALLET}
        initialPrime={SAMPLE_PRIME}
        liveStreamOverride={liveStream}
      />,
    );
    expect(liveHtml).toContain("Live");
    expect(liveHtml).toContain("$1,400.00");
    expect(liveHtml).toContain("$1,850.00");
    expect(liveHtml).toContain("Spot (live) + Perps margin + uPnL");
    expect(liveHtml).not.toMatch(/ style\s*=/);

    const staleHtml = markup(
      <PrimeEquityBanner
        wallet={WALLET}
        initialPrime={SAMPLE_PRIME}
        liveStreamOverride={{
          status: "stale",
          ticks: {},
          lastHeartbeatAt: null,
          lastErrorReason: "stream_disconnected",
        }}
      />,
    );
    expect(staleHtml).toContain("Reconnecting…");
    expect(staleHtml).toContain("$1,300.00");
    expect(staleHtml).toContain("$1,750.00");
    expect(staleHtml).not.toMatch(/ style\s*=/);
  });
});
