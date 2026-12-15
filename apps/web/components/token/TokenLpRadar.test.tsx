import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { TokenLpRadar } from "./TokenLpRadar";
import { buildLpDrainAlert, type TokenLpPayload } from "./TokenLpRadarClient";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const NOW = 1_797_000_000_000;
const INLINE_ATTR = ["sty", "le="].join("");

const DRAIN_LP: TokenLpPayload = {
  mint: SOL_MINT,
  poolAddress: POOL,
  events: [
    {
      id: "ev-remove",
      kind: "remove",
      blockTimestamp: NOW - 12 * 60_000,
      txHash: "1".repeat(64),
      txFromAddress: WALLET,
      baseTokenAmount: "2000",
      quoteTokenAmount: "300000",
      volumeUsd: 420_000,
    },
    {
      id: "ev-add",
      kind: "add",
      blockTimestamp: NOW - 40 * 60_000,
      txHash: "2".repeat(64),
      txFromAddress: WALLET,
      baseTokenAmount: "500",
      quoteTokenAmount: "75000",
      volumeUsd: 100_000,
    },
  ],
  summary: {
    windowMs: 86_400_000,
    addCount24h: 1,
    removeCount24h: 1,
    addedUsd24h: 100_000,
    removedUsd24h: 420_000,
    netFlowUsd24h: -320_000,
    largestRemoval24h: {
      id: "ev-remove",
      txHash: "1".repeat(64),
      volumeUsd: 420_000,
      blockTimestamp: NOW - 12 * 60_000,
      ageMs: 12 * 60_000,
    },
    significantDrain: true,
  },
  source: "coingecko",
  observedAt: NOW,
  reason: null,
};

const PLAN_ERROR_LP: TokenLpPayload = {
  mint: SOL_MINT,
  poolAddress: POOL,
  events: [],
  summary: {
    windowMs: 86_400_000,
    addCount24h: null,
    removeCount24h: null,
    addedUsd24h: null,
    removedUsd24h: null,
    netFlowUsd24h: null,
    largestRemoval24h: null,
    significantDrain: false,
  },
  source: null,
  observedAt: null,
  reason: "plan_error",
};

describe("TokenLpRadar & buildLpDrainAlert", () => {
  it("builds a concise drain alert headline when >= $50k LP was removed within 24h", () => {
    const alert = buildLpDrainAlert(DRAIN_LP, NOW);
    expect(alert).not.toBeNull();
    expect(alert?.severity).toBe("danger");
    expect(alert?.title).toContain("$420K LP removed 12m ago");
    expect(buildLpDrainAlert(PLAN_ERROR_LP, NOW)).toBeNull();
  });

  it("renders drain banner, 24h flow summary, event feed, and zero inline styles", () => {
    const html = markup(
      <TokenLpRadar mint={SOL_MINT} symbol="SOL" initialData={DRAIN_LP} nowMs={NOW} />,
    );
    expect(html).toContain("Live LP Radar");
    expect(html).toContain("Drain alert");
    expect(html).toContain("$420K LP removed 12m ago");
    expect(html).toContain("$320K");
    expect(html).toContain("Remove");
    expect(html).toContain("Add LP");
    expect(html).toContain("On-chain pool liquidity events provided by CoinGecko.");
    expect(html).not.toContain(INLINE_ATTR);
  });

  it("fails closed with explicit Analyst+ message on Demo/Keyless plan_error", () => {
    const html = markup(
      <TokenLpRadar mint={SOL_MINT} symbol="SOL" initialData={PLAN_ERROR_LP} nowMs={NOW} />,
    );
    expect(html).toContain("Analyst+ required");
    expect(html).toContain("requires a CoinGecko Analyst+ API plan");
    expect(html).not.toContain(INLINE_ATTR);
  });
});
