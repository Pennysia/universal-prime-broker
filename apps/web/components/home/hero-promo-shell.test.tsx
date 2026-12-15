import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { enrichTokens, type MarketPulse } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import { HeroPromoShell, resolveHeroPromos } from "./HeroPromoShell";

const UP_PULSE: MarketPulse = {
  upCount: 42,
  downCount: 18,
  weightedChange24h: 2.1,
  totalVolume24h: 10_000_000_000,
  totalMarketCap: 200_000_000_000,
  marks: [],
};

const DOWN_PULSE: MarketPulse = {
  ...UP_PULSE,
  upCount: 14,
  downCount: 46,
};

const FLAT_PULSE: MarketPulse = {
  ...UP_PULSE,
  upCount: 0,
  downCount: 0,
};

const BASE_INTEL: HeroIntelligenceData = {
  global: {
    totalMarketCapUsd: 2e12,
    totalVolume24hUsd: 6e10,
    marketCapChange24hPct: null,
    btcDominancePct: 54,
    ethDominancePct: 12,
    solDominancePct: 2.5,
  },
  solSentiment: null,
  gainers: [],
  losers: [],
  trending: null,
  trendingPools: [],
  news: [],
  observedAt: 1_797_120_000_000,
  source: "coingecko",
};

describe("HeroPromoShell", () => {
  it("resolves all 6 content-driven Apple promo tones (green on up days, red on down days, calm fallbacks)", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS);
    const up = resolveHeroPromos(tokens, UP_PULSE, BASE_INTEL);
    expect(up.map((p) => p.tone)).toEqual(["green", "blue", "green", "teal", "orange", "violet"]);

    const down = resolveHeroPromos(tokens, DOWN_PULSE, BASE_INTEL);
    expect(down.map((p) => p.tone)).toEqual(["red", "blue", "red", "teal", "orange", "violet"]);

    const flat = resolveHeroPromos(tokens, FLAT_PULSE, BASE_INTEL);
    expect(flat.map((p) => p.tone)).toEqual(["blue", "blue", "amber", "teal", "orange", "violet"]);

    const capDown = resolveHeroPromos(tokens, UP_PULSE, {
      ...BASE_INTEL,
      global: {
        totalMarketCapUsd: 2e12,
        totalVolume24hUsd: 6e10,
        marketCapChange24hPct: -2.4,
        btcDominancePct: 54,
        ethDominancePct: 12,
        solDominancePct: 2.5,
      },
    });
    expect(capDown[0].tone).toBe("red");
    expect(capDown[2].tone).toBe("red");
  });

  it("renders active shell with link CTA and peek shell without interactive links or inline styles", () => {
    const promo = resolveHeroPromos(enrichTokens(REVIEWED_TOKENS), UP_PULSE, BASE_INTEL)[0];
    const activeHtml = markup(
      <HeroPromoShell promo={promo}>
        <div>Inner card</div>
      </HeroPromoShell>,
    );
    expect(activeHtml).toContain('data-promo-tone="green"');
    expect(activeHtml).toContain("Market pulse");
    expect(activeHtml).toContain('href="/explore?tab=markets"');
    expect(activeHtml).toContain("See more ›");
    expect(activeHtml).not.toMatch(/ style\s*=/);

    const peekHtml = markup(
      <HeroPromoShell promo={promo} peek>
        <div>Peek card</div>
      </HeroPromoShell>,
    );
    expect(peekHtml).toContain('data-promo-tone="green"');
    expect(peekHtml).not.toContain("<a ");
    expect(peekHtml).not.toMatch(/ style\s*=/);
  });
});
