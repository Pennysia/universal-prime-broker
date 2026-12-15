import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { PreTradeAlertsStrip } from "./PreTradeAlertsStrip";
import type { TokenLpPayload } from "./TokenLpRadarClient";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const NOW = 1_797_000_000_000;
const INLINE_ATTR = ["sty", "le="].join("");

const LP_DRAIN: TokenLpPayload = {
  mint: SOL_MINT,
  poolAddress: POOL,
  events: [],
  summary: {
    windowMs: 86_400_000,
    addCount24h: 0,
    removeCount24h: 2,
    addedUsd24h: 0,
    removedUsd24h: 450_000,
    netFlowUsd24h: -450_000,
    largestRemoval24h: {
      id: "ev-1",
      txHash: "1".repeat(64),
      volumeUsd: 420_000,
      blockTimestamp: NOW - 15 * 60_000,
      ageMs: 15 * 60_000,
    },
    significantDrain: true,
  },
  source: "coingecko",
  observedAt: NOW,
  reason: null,
};

const LP_UNAVAILABLE: TokenLpPayload = {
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

describe("PreTradeAlertsStrip LP drain integration", () => {
  it("surfaces a recent large LP removal alert when observed", () => {
    const html = markup(
      <PreTradeAlertsStrip
        mint={SOL_MINT}
        symbol="SOL"
        orderUsd={1_000}
        slippageBps={50}
        change24hPct={2.1}
        isPerp={false}
        leverage={1}
        vsMarketCentiBps={null}
        initialIntel={null}
        initialLp={LP_DRAIN}
      />,
    );
    expect(html).toContain("1 trade alert");
    expect(html).toContain("$420K LP removed 15m ago");
    expect(html).not.toContain(INLINE_ATTR);
  });

  it("fails closed silently when LP telemetry is unavailable on Demo/Keyless", () => {
    const html = markup(
      <PreTradeAlertsStrip
        mint={SOL_MINT}
        symbol="SOL"
        orderUsd={1_000}
        slippageBps={50}
        change24hPct={2.1}
        isPerp={false}
        leverage={1}
        vsMarketCentiBps={null}
        initialIntel={null}
        initialLp={LP_UNAVAILABLE}
      />,
    );
    expect(html).toBe("");
  });
});
