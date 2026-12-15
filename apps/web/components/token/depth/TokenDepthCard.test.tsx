import { unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { markup } from "../../../lib/ui/testing";
import { TokenDepthCard, type TokenDepthWithRef } from "./TokenDepthCard";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const NOW = unixMs(1_760_000_000_000);

const DEPTH_WITH_REF: TokenDepthWithRef = {
  mint: SOL_MINT,
  quoteMint: USDC_MINT,
  observedAt: NOW,
  source: "providers",
  referencePriceUsd: "100.00",
  referenceObservedAt: NOW,
  referenceReason: null,
  tiers: [
    {
      sizeUsd: 100,
      outRaw: "1002000000",
      impactBps: 0,
      vsReferenceBps: -20,
      provider: "jupiter",
      available: true,
    },
    {
      sizeUsd: 1_000,
      outRaw: "9950000000",
      impactBps: 50,
      vsReferenceBps: 50,
      provider: "raydium",
      available: true,
    },
    {
      sizeUsd: 10_000,
      outRaw: "98000000000",
      impactBps: 200,
      vsReferenceBps: 200,
      provider: "jupiter",
      available: true,
    },
    {
      sizeUsd: 50_000,
      outRaw: null,
      impactBps: null,
      vsReferenceBps: null,
      provider: null,
      available: false,
    },
  ],
};

describe("TokenDepthCard vs Global Ref column", () => {
  it("renders vs Global Ref bps badges (improvement and cost) and CoinGecko reference subtitle", () => {
    const html = markup(
      <TokenDepthCard mint={SOL_MINT} symbol="SOL" decimals={9} initialData={DEPTH_WITH_REF} />,
    );
    expect(html).toContain("vs Global Ref");
    expect(html).toContain("Global ref $100.00 (CoinGecko)");
    expect(html).toContain("−20 bps");
    expect(html).toContain("+50 bps");
    expect(html).toContain("+200 bps");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders fail-closed dashes when global reference is stale or absent", () => {
    const stale: TokenDepthWithRef = {
      ...DEPTH_WITH_REF,
      referencePriceUsd: null,
      referenceObservedAt: null,
      referenceReason: "stale_reference",
      tiers: DEPTH_WITH_REF.tiers.map((t) => ({ ...t, vsReferenceBps: null })),
    };
    const html = markup(
      <TokenDepthCard mint={SOL_MINT} symbol="SOL" decimals={9} initialData={stale} />,
    );
    expect(html).toContain("vs Global Ref");
    expect(html).toContain("Live USDC → SOL quotes vs $100 baseline");
    expect(html).not.toContain("−20 bps");
    expect(html).not.toContain("+200 bps");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
