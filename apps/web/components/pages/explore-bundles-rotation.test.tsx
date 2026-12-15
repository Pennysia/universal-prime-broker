import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { type EnrichedToken, enrichTokens } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import type { MacroRegimeWire, SectorRotationWire } from "../markets/macro-regime-types";
import { CategoryBundleCard } from "./CategoryBundleCard";
import { ExploreBundlesTab } from "./ExploreBundlesTab";

const NOW = 1_797_100_000_000;

function pickTokens(symbols: readonly string[]): EnrichedToken[] {
  const enriched = enrichTokens(REVIEWED_TOKENS, undefined);
  return symbols.map((sym) => {
    const found = enriched.find((t) => t.symbol === sym);
    if (found === undefined) throw new Error(`missing token ${sym}`);
    return found;
  });
}

const SAMPLE_ROTATIONS: readonly SectorRotationWire[] = [
  {
    categoryId: "meme",
    label: "Meme",
    trending: true,
    matchedTrendingCategory: {
      id: "solana-meme-coins",
      name: "Solana Meme Coins",
      change24hPct: 11.4,
    },
    catalystHeadline: "Solana meme coin volumes surge led by BONK and WIF",
    catalystPostedAt: NOW - 1_800_000,
    avgFundingHourlyBps: 0.21,
    annualizedFundingPct: 18.4,
    fundingRegime: "crowded_long",
    perpMarketCount: 2,
  },
  {
    categoryId: "token",
    label: "Token",
    trending: false,
    matchedTrendingCategory: null,
    catalystHeadline: null,
    catalystPostedAt: null,
    avgFundingHourlyBps: 0.06,
    annualizedFundingPct: 5.26,
    fundingRegime: "neutral",
    perpMarketCount: 2,
  },
  {
    categoryId: "wrapped",
    label: "Wrapped",
    trending: false,
    matchedTrendingCategory: null,
    catalystHeadline: null,
    catalystPostedAt: null,
    avgFundingHourlyBps: -0.08,
    annualizedFundingPct: -7.01,
    fundingRegime: "negative_carry",
    perpMarketCount: 2,
  },
  {
    categoryId: "fund",
    label: "Fund",
    trending: false,
    matchedTrendingCategory: null,
    catalystHeadline: null,
    catalystPostedAt: null,
    avgFundingHourlyBps: null,
    annualizedFundingPct: null,
    fundingRegime: "spot_only",
    perpMarketCount: 0,
  },
];

const SAMPLE_REGIME: MacroRegimeWire = {
  insights: { items: [], observedAt: NOW, reason: null },
  fearGreed: { days: "30", points: [], latest: null, regime: null, observedAt: NOW, reason: null },
  marketCap: {
    days: "30",
    points: [],
    volumes: [],
    change30dPct: null,
    observedAt: NOW,
    reason: null,
  },
  defi: null,
  trendingCategories: [],
  sectorRotation: SAMPLE_ROTATIONS,
  observedAt: NOW,
  source: "coingecko",
};

describe("Catalyst-to-Flow Sector Rotation on /explore Bundles", () => {
  it("renders Trending Now pill, catalyst headline, and all four Sector Perp Funding regimes with zero inline styles", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, undefined);
    const html = markup(
      <ExploreBundlesTab
        tokens={tokens}
        verifiedOnly={false}
        onVerifiedOnly={() => undefined}
        initialMacroRegime={SAMPLE_REGIME}
      />,
    );

    expect(html).toContain("Trending Now");
    expect(html).toContain("Solana meme coin volumes surge led by BONK and WIF");
    expect(html).toContain("Crowded long");
    expect(html).toContain("+0.21 bps/h");
    expect(html).toContain("Neutral");
    expect(html).toContain("Negative carry");
    expect(html).toContain("Spot only");
    expect(html).toContain("Buy Sector Basket");
    expect(html).not.toContain("Spot only</span><span>·");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("gates Buy Sector Basket checkout on >= 2 verified Solana mints", () => {
    const [bonk, wif] = pickTokens(["BONK", "WIF"]);
    if (bonk === undefined || wif === undefined) throw new Error("expected BONK & WIF");

    // 2 verified Solana mints -> Buy Sector Basket renders.
    const verifiedHtml = markup(
      <CategoryBundleCard
        anchor="bundle-meme"
        title="Meme bundle"
        about="Solana meme coins."
        tokens={[bonk, wif]}
        rotation={SAMPLE_ROTATIONS[0] ?? null}
      />,
    );
    expect(verifiedHtml).toContain("Buy Sector Basket");
    expect(verifiedHtml).toContain("Preview quotes");
    expect(verifiedHtml).toContain("Trending Now");
    expect(verifiedHtml).toContain("Crowded long");

    // Only 1 verified Solana mint (second is unverified ecosystem token) -> Buy Sector Basket hidden.
    const unverifiedSecond: EnrichedToken = { ...wif, verified: false };
    const gatedHtml = markup(
      <CategoryBundleCard
        anchor="bundle-meme-unverified"
        title="Meme bundle"
        about="Solana meme coins."
        tokens={[bonk, unverifiedSecond]}
        rotation={SAMPLE_ROTATIONS[3] ?? null}
      />,
    );
    expect(gatedHtml).toContain("Spot only");
    expect(gatedHtml).not.toContain("Buy Sector Basket");
    expect(gatedHtml).not.toContain("Preview quotes");
    expect(gatedHtml).toContain("requires at least 2 verified Solana mints");
    expect(gatedHtml).not.toMatch(/ style\s*=/);
  });
});
