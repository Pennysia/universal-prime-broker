import { PROVIDER_ORDER, type ProviderId } from "@upb/core/model/offer";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import {
  ChangePopover,
  MarketCapPopover,
  PricePopover,
  VolumePopover,
} from "../../components/home/TokenMetricPopovers";
import {
  BuyFlowPopover,
  HoldersPopover,
  LiquidityPopover,
  ProvidersPopover,
} from "../../components/home/TokenOnchainPopovers";
import type { LaunchpadToken } from "../../components/markets/types";
import { launchpadToEnrichedToken } from "../../components/pages/explore-launchpad";
import { enrichTokens, type TokenMarketData } from "../market/catalog";
import { markup } from "../ui/testing";
import { eligibleProvidersForToken } from "./token-eligibility";

const ALL_ACTIVE: readonly ProviderId[] = PROVIDER_ORDER;

const SAMPLE_LAUNCHPAD: LaunchpadToken = {
  mint: "CpLZeXgWWSt3EqEPtqGGxMKNngK2yfJU1oBdXCUfMtSq",
  symbol: "LAUNCH",
  name: "Launchpad Test",
  poolAddress: "Gi1q5ZtNKAfdrix5EJEjVxg8P3kMGZ2UFNJbPwqqn1V1",
  dex: "pumpswap",
  program: "spl-token",
  priceUsd: "0.00042",
  liquidityUsd: 45_000,
  volume24hUsd: 120_000,
  fdvUsd: 420_000,
  holders: 512,
  top10HoldersPct: 18.4,
  mintAuthority: null,
  freezeAuthority: null,
  extensions: null,
  advisoryStatus: "none",
  createdAt: 1_797_000_000_000,
  observedAt: 1_797_000_180_000,
  fetchedAt: 1_797_000_180_000,
  source: { id: "geckoterminal", endpoint: "GT solana new_pools" },
  gates: { passed: true, grade: "pass", flags: [], reasons: [] },
};

describe("Per-token provider eligibility and column hover popovers", () => {
  const jito = REVIEWED_TOKENS.find((t) => t.symbol === "JitoSOL");
  const usdc = REVIEWED_TOKENS.find((t) => t.symbol === "USDC");
  const aapl = REVIEWED_TOKENS.find((t) => t.symbol === "AAPLx");
  const sol = REVIEWED_TOKENS.find((t) => t.symbol === "SOL");

  const market: TokenMarketData[] = sol
    ? [
        {
          mint: sol.mint,
          priceUsd: 185,
          change1hPct: 0.75,
          change24hPct: 4.2,
          change7dPct: -2.1,
          marketCapUsd: 88_000_000_000,
          volume24hUsd: 4_200_000_000,
          volumeChange24hPct: 12.4,
          high24hUsd: 190,
          low24hUsd: 175,
          holders: 3_800_000,
          liquidityUsd: 17_000_000,
          buySharePct: 60,
          sparkline7d: [175, 180, 185],
          observedAt: 1_797_000_000_000,
        },
      ]
    : [];

  const enriched = enrichTokens(REVIEWED_TOKENS, market);
  const bySym = (sym: string) => {
    const found = enriched.find((t) => t.symbol === sym);
    if (!found) throw new Error(`Missing token ${sym}`);
    return found;
  };

  it("matches venues honestly by token category, Token-2022 program, and confirmed launchpad DEX", () => {
    if (jito) {
      const m = eligibleProvidersForToken(bySym("JitoSOL"), ALL_ACTIVE);
      expect(m.specialty).toContain("sanctum");
      expect(m.specialty).toContain("sanctum_infinity");
      expect(m.ordered).not.toContain("pumpfun");
      expect(m.ordered).not.toContain("saber");
    }

    if (usdc) {
      const m = eligibleProvidersForToken(bySym("USDC"), ALL_ACTIVE);
      expect(m.specialty).toContain("saber");
      expect(m.ordered).not.toContain("sanctum");
      expect(m.ordered).not.toContain("pumpfun");
    }

    if (aapl) {
      const aaplToken = bySym("AAPLx");
      const m = eligibleProvidersForToken(aaplToken, ALL_ACTIVE);
      expect(m.ordered).toContain("jupiter");
      expect(m.ordered).toContain("orca");
      expect(m.ordered).not.toContain("sanctum");
      expect(m.ordered).not.toContain("saber");
      expect(m.ordered).not.toContain("pumpfun");
      if (aaplToken.program === "token-2022") {
        expect(m.ordered).not.toContain("raydium_amm");
      }
    }

    const launchToken = launchpadToEnrichedToken(SAMPLE_LAUNCHPAD, new Map());
    const launchMatch = eligibleProvidersForToken(launchToken, ALL_ACTIVE);
    expect(launchMatch.confirmedDex).toBe("pumpswap");
    expect(launchMatch.ordered[0]).toBe("pumpswap");
    expect(launchMatch.ordered).not.toContain("sanctum");
    expect(launchMatch.ordered).not.toContain("saber");
  });

  it("renders every interactive column popover with source attribution and zero inline styles", () => {
    const solToken = bySym("SOL");
    const panels = [
      markup(<PricePopover token={solToken} />),
      markup(<ChangePopover token={solToken} />),
      markup(<MarketCapPopover token={solToken} />),
      markup(<VolumePopover token={solToken} />),
      markup(<BuyFlowPopover token={solToken} />),
      markup(<LiquidityPopover token={solToken} />),
      markup(<HoldersPopover token={solToken} />),
      markup(<ProvidersPopover token={solToken} activeProviders={ALL_ACTIVE} />),
    ];

    expect(panels[0]).toContain("24h Low");
    expect(panels[0]).toContain("24h High");
    expect(panels[1]).toContain("1h change");
    expect(panels[1]).toContain("7d change");
    expect(panels[2]).toContain("Token program");
    expect(panels[3]).toContain("Vol / Liquidity");
    expect(panels[4]).toContain("Buys 60%");
    expect(panels[4]).toContain("Sells 40%");
    expect(panels[5]).toContain("GeckoTerminal ↗");
    expect(panels[6]).toContain("Solscan ↗");
    expect(panels[6]).toContain("3,800,000");
    expect(panels[7]).toContain("Compare live quotes →");
    expect(panels[7]).toContain("Sanctum");
    for (const html of panels) {
      expect(html).not.toMatch(/ style\s*=/);
    }
  });
});
