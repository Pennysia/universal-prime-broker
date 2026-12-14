import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { enrichTokens } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import type { PerpsAccountPositionWire } from "../account/perps-account-api";
import type { NewsArticleWire } from "../markets/intelligence-types";
import { HoldingBriefDrawer } from "./HoldingBriefDrawer";
import { PortfolioBagBrief } from "./PortfolioBagBrief";
import {
  formatBufferBpsPct,
  holdingDecisionMetrics,
  matchBagNews,
  perpLiquidationBufferBps,
} from "./portfolio-bag-intel";
import type { PortfolioHolding } from "./portfolio-math";

const SOL_TOKEN = enrichTokens(REVIEWED_TOKENS, [
  {
    mint: "So11111111111111111111111111111111111111112",
    priceUsd: 140,
    change1hPct: 0.8,
    change24hPct: 10,
    change7dPct: 14.5,
    marketCapUsd: 68_000_000_000,
    volume24hUsd: 3_400_000_000,
    high24hUsd: 150,
    low24hUsd: 120,
    liquidityUsd: 420_000_000,
    buySharePct: 62,
    sparkline7d: [122, 125, 130, 134, 140],
    observedAt: 1_797_000_000_000,
  },
]).find((t) => t.symbol === "SOL");

if (!SOL_TOKEN) throw new Error("expected SOL token");

const SOL_HOLDING: PortfolioHolding = {
  token: SOL_TOKEN,
  raw: 10_000_000_000n,
  balanceText: "10 SOL",
  valueUsd: 1_400,
  sharePct: 75,
};

const BTC_PERP: PerpsAccountPositionWire = {
  venue: "jupiter_perps",
  symbol: "BTC",
  side: "long",
  sizeBase: "0.05",
  entryPriceUsd: "90000",
  markPriceUsd: "100000",
  collateralUsd: "1000",
  unrealizedPnlUsd: "500",
  fundingUsd: null,
  liquidationPriceUsd: "85000",
  isolated: true,
};

const NEWS: readonly NewsArticleWire[] = [
  {
    title: "Solana DEX volume hits fresh monthly high",
    url: "https://example.com/sol-news",
    sourceName: "CoinDesk",
    author: null,
    postedAt: 1_797_000_000_000 - 3_600_000,
    relatedCoinIds: ["solana"],
  },
  {
    title: "Bitcoin ETF inflows accelerate into week close",
    url: "https://example.com/btc-news",
    sourceName: "The Block",
    author: null,
    postedAt: 1_797_000_000_000 - 7_200_000,
    relatedCoinIds: ["bitcoin"],
  },
  {
    title: "Console makers unveil new hardware lineup",
    url: "https://example.com/console",
    sourceName: "TechWire",
    author: null,
    postedAt: 1_797_000_000_000 - 10_800_000,
    relatedCoinIds: [],
  },
];

describe("Portfolio bag intelligence and inline holding briefs", () => {
  it("computes holding decision metrics and matches bag headlines without false word substrings", () => {
    const metrics = holdingDecisionMetrics(SOL_HOLDING);
    expect(metrics.pnl24hUsd).toBeCloseTo(127.27, 1);
    expect(metrics.rangePct).toBeCloseTo(66.67, 1);
    expect(metrics.volToMcapPct).toBeCloseTo(5.0, 1);
    expect(perpLiquidationBufferBps(BTC_PERP)).toBe(1_500n);
    expect(formatBufferBpsPct(1_500n)).toBe("15%");

    const matched = matchBagNews([SOL_HOLDING], [BTC_PERP], NEWS, 5);
    expect(matched.bagNews).toHaveLength(2);
    expect(matched.bagNews[0]?.matchedSymbols).toEqual(["SOL"]);
    expect(matched.bagNews[1]?.matchedSymbols).toEqual(["BTC"]);
    // "Console" must not match "SOL"
    expect(matched.broaderNews).toHaveLength(1);
    expect(matched.broaderNews[0]?.title).toContain("Console");
  });

  it("renders PortfolioBagBrief and HoldingBriefDrawer without inline styles", () => {
    const briefHtml = markup(
      <PortfolioBagBrief
        holdings={[SOL_HOLDING]}
        perpsPositions={[BTC_PERP]}
        news={NEWS}
        nowMs={1_797_000_000_000}
      />,
    );
    expect(briefHtml).toContain("For your bag");
    expect(briefHtml).toContain("Solana DEX volume hits fresh monthly high");
    expect(briefHtml).toContain("Bitcoin ETF inflows accelerate into week close");
    expect(briefHtml).toContain("15% to liq");
    expect(briefHtml).not.toMatch(/ style\s*=/);

    const drawerHtml = markup(
      <table>
        <tbody>
          <HoldingBriefDrawer
            holding={SOL_HOLDING}
            news={NEWS}
            colSpan={8}
            nowMs={1_797_000_000_000}
          />
        </tbody>
      </table>,
    );
    expect(drawerHtml).toContain("Buy more SOL →");
    expect(drawerHtml).toContain("Sell / Trim");
    expect(drawerHtml).toContain("62% buys");
    expect(drawerHtml).toContain("Solana DEX volume hits fresh monthly high");
    expect(drawerHtml).not.toMatch(/ style\s*=/);
  });
});
