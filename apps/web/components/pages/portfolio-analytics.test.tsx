import type { WalletBalances } from "@upb/core/contract/balances";
import { lamports, type Mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { markup } from "../../lib/ui/testing";
import { PortfolioAnalytics } from "./PortfolioAnalytics";
import { buildPortfolioAnalytics } from "./portfolio-analytics";
import { buildPortfolioSummary, SOL_MINT, USDC_MINT } from "./portfolio-math";

const BONK = REVIEWED_TOKENS.find((t) => t.symbol === "BONK");

describe("PortfolioAnalytics and risk alerts", () => {
  it("computes 24h P&L, alpha vs SOL, concentration grade, dry powder, and live alerts", () => {
    const JUP = REVIEWED_TOKENS.find((t) => t.symbol === "JUP");
    const market: TokenMarketData[] = [
      {
        mint: SOL_MINT as Mint,
        priceUsd: 200,
        change1hPct: 0.4,
        change24hPct: 5,
        change7dPct: 12,
        volume24hUsd: 2_000_000_000,
        marketCapUsd: 90_000_000_000,
        high24hUsd: 205,
        low24hUsd: 190,
        sparkline7d: [185, 195, 200],
        observedAt: 1_797_000_000_000,
      },
      {
        mint: USDC_MINT as Mint,
        priceUsd: 1,
        change1hPct: 0,
        change24hPct: 0,
        change7dPct: 0,
        volume24hUsd: 5_000_000_000,
        marketCapUsd: 35_000_000_000,
        high24hUsd: 1,
        low24hUsd: 1,
        sparkline7d: [1, 1, 1],
        observedAt: 1_797_000_000_000,
      },
      ...(BONK
        ? [
            {
              mint: BONK.mint,
              priceUsd: 0.00002,
              change1hPct: -1.5,
              change24hPct: -14,
              change7dPct: -8,
              volume24hUsd: 200_000_000,
              marketCapUsd: 1_500_000_000,
              high24hUsd: 0.000024,
              low24hUsd: 0.000019,
              sparkline7d: [2.4, 2.2, 2.0],
              observedAt: 1_797_000_000_000,
            },
          ]
        : []),
      ...(JUP
        ? [
            {
              mint: JUP.mint,
              priceUsd: 1.2,
              change1hPct: 2.1,
              change24hPct: 11.5,
              change7dPct: 16,
              volume24hUsd: 150_000_000,
              marketCapUsd: 1_800_000_000,
              high24hUsd: 1.25,
              low24hUsd: 1.05,
              sparkline7d: [1.0, 1.1, 1.2],
              observedAt: 1_797_000_000_000,
            },
          ]
        : []),
    ];

    const enriched = enrichTokens(REVIEWED_TOKENS, market);
    const balances: WalletBalances = {
      owner: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
      lamports: lamports(10_000_000_000n), // 10 SOL = $2,000 (concentrated!)
      tokens: {
        ...(BONK ? { [BONK.mint]: raw(25_000_000_000_00n) } : {}), // 25M BONK * 0.00002 = $500
      },
      fetchedAt: unixMs(1_797_000_000_000),
    };

    const summary = buildPortfolioSummary(balances, enriched);
    const report = buildPortfolioAnalytics({
      summary,
      perpsAccount: null,
      savedTokens: enriched.filter((t) => t.symbol === "BONK" || t.symbol === "JUP"),
      solChange24hPct: 5,
    });

    expect(report).not.toBeNull();
    expect(report?.concentrationGrade).toBe("concentrated");
    expect(report?.topHoldingSymbol).toBe("SOL");
    expect(report?.stableSharePct).toBe(0);
    expect(report?.topContributor?.symbol).toBe("SOL");
    expect(report?.worstContributor?.symbol).toBe("BONK");
    const alertCodes = report?.alerts.map((a) => a.code) ?? [];
    expect(alertCodes).toEqual(
      expect.arrayContaining([
        "single_asset_concentration",
        "holding_mover_BONK",
        "watchlist_mover_JUP",
      ]),
    );
    // BONK is already alerted as an active holding mover so it must not duplicate as a watchlist alert.
    expect(alertCodes).not.toContain("watchlist_mover_BONK");

    const html = markup(
      <PortfolioAnalytics
        summary={summary}
        perpsAccount={null}
        savedTokens={enriched.filter((t) => t.symbol === "BONK")}
        solChange24hPct={5}
      />,
    );
    expect(html).toContain("Portfolio analytics &amp; risk alerts");
    expect(html).toContain("Alpha vs SOL (24h)");
    expect(html).toContain("Live portfolio alerts");
    expect(html).toContain('preserveAspectRatio="none"');
    expect(html).toContain("Data provided by CoinGecko".replace("Data", "data"));
    expect(html).not.toMatch(/ style\s*=/);
  });
});
