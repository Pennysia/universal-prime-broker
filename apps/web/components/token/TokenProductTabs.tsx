"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import type { ReactNode } from "react";
import type { TokenMarketData } from "../../lib/market/catalog";
import { TokenDepthCard } from "./depth/TokenDepthCard";
import { TokenPoolsTable } from "./depth/TokenPoolsTable";
import { TokenTradesTable } from "./depth/TokenTradesTable";
import { FinancialsPanel } from "./FinancialsPanel";
import { ProductTabs } from "./ProductTabs";
import type { TokenProfileData, TokenTier } from "./profile-types";
import { SecurityBountyCard } from "./SecurityBountyCard";
import { TokenCexDepthCard } from "./TokenCexDepthCard";
import { TokenSafetyStack } from "./TokenGtScoreCard";
import { TokenAboutPanel, TokenSafetyPanel } from "./TokenInfoPanels";
import { TokenLpRadar } from "./TokenLpRadar";
import { TokenomicsPanel } from "./TokenomicsPanel";
import { TokenSentimentCard } from "./TokenSentimentCard";
import { TokenTreasuriesCard } from "./TokenTreasuriesCard";
import { TopHoldersPanel } from "./TopHoldersPanel";

export interface TokenProductTabsProps {
  readonly token: TokenInfo;
  readonly tier: TokenTier;
  readonly resolvedMarket: TokenMarketData | null;
  readonly livePriceUsd: number | null;
  readonly allTokens: readonly TokenInfo[];
  readonly marketByMint: ReadonlyMap<string, TokenMarketData>;
  readonly liveProfile: TokenProfileData | null;
  readonly offersPanel: ReactNode;
  readonly offersEnabled: boolean;
  readonly offersCount: number;
  readonly perpsPanel?: ReactNode;
  readonly perpsCount?: number;
  readonly ordersPanel: ReactNode;
}

/** Composes all token analytics, offers, security, holders, financials, and orders tabs. */
export function TokenProductTabs({
  token,
  tier,
  resolvedMarket,
  livePriceUsd,
  allTokens,
  marketByMint,
  liveProfile,
  offersPanel,
  offersEnabled,
  offersCount,
  perpsPanel,
  perpsCount = 0,
  ordersPanel,
}: TokenProductTabsProps) {
  const baseProps = { mint: token.mint, symbol: token.symbol };
  const tokenMeta = { tokenKey: token.mint, symbol: token.symbol, name: token.name };
  return (
    <ProductTabs
      offers={offersPanel}
      offersEnabled={offersEnabled}
      offersCount={offersCount}
      perps={perpsPanel}
      perpsCount={perpsCount}
      about={
        <TokenAboutPanel
          token={token}
          market={resolvedMarket}
          allTokens={allTokens}
          marketByMint={marketByMint}
          profile={liveProfile}
          sentiment={<TokenSentimentCard token={token} initialProfile={liveProfile} />}
          depth={
            <>
              <TokenDepthCard {...baseProps} decimals={token.decimals} />
              <TokenCexDepthCard {...baseProps} coinKey={token.coingeckoId ?? token.mint} />
              <TokenTreasuriesCard symbol={token.symbol} coingeckoId={token.coingeckoId} />
            </>
          }
        />
      }
      tokenomics={<TokenomicsPanel {...tokenMeta} />}
      safety={<TokenSafetyPanel token={token} tier={tier} />}
      safetyExtra={
        <>
          <SecurityBountyCard {...tokenMeta} />
          <TokenSafetyStack {...baseProps} />
          <TokenLpRadar {...baseProps} />
        </>
      }
      holders={<TopHoldersPanel {...baseProps} currentPriceUsd={livePriceUsd} />}
      financials={<FinancialsPanel {...tokenMeta} />}
      pools={<TokenPoolsTable {...baseProps} />}
      trades={<TokenTradesTable {...baseProps} />}
      orders={ordersPanel}
    />
  );
}
