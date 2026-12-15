"use client";

import type { MarketSnapshot } from "@upb/core/contract/market";
import type { MetaView } from "@upb/core/contract/meta";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useMemo } from "react";
import { useResource } from "../../lib/api/useResource";
import {
  biggestMovers,
  type EnrichedToken,
  enrichTokens,
  marketPulse,
} from "../../lib/market/catalog";
import { useMarketIntelligence } from "../../lib/market/intelligence-client";
import { useExpandedCatalog } from "../../lib/market/universe-catalog";
import { usePerpsEnrichedTokens } from "../../lib/perps/token-perps";
import { Explore } from "./Explore";
import { FeaturedArticlesPanel } from "./FeaturedArticlesPanel";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import { HeroSpotlight } from "./HeroSpotlight";
import { MarketNewsPanel } from "./MarketNewsPanel";
import { MarketOverviewSection } from "./MarketOverviewSection";
import styles from "./Storefront.module.css";

export interface StorefrontViewProps {
  readonly market: MarketSnapshot | null;
  readonly meta: MetaView | null;
  readonly intelligence?: HeroIntelligenceData | null;
  readonly expandedTokens?: readonly EnrichedToken[];
}

/** Pure presentational storefront rendered from live market, metadata, and intelligence snapshots. */
export function StorefrontView({
  market,
  meta,
  intelligence = null,
  expandedTokens,
}: StorefrontViewProps) {
  const tokens = useMemo(() => enrichTokens(REVIEWED_TOKENS, market?.tokens), [market]);
  const exploreTokens = expandedTokens ?? tokens;
  const activeProviders = useMemo(
    () => (meta ? meta.providers.filter((p) => p.enabled).map((p) => p.id) : null),
    [meta],
  );
  const pulse = useMemo(() => marketPulse(exploreTokens), [exploreTokens]);
  const movers = useMemo(() => biggestMovers(exploreTokens), [exploreTokens]);

  return (
    <div className={styles["stack"]}>
      <h1 className={styles["srOnly"]}>Pennysia — Solana Spot &amp; Perps Prime Broker</h1>
      <HeroSpotlight
        tokens={exploreTokens}
        pulse={pulse}
        movers={movers}
        meta={meta}
        intelligence={intelligence}
        belowHealth={<MarketOverviewSection tokens={exploreTokens} />}
      />
      <Explore tokens={exploreTokens} activeProviders={activeProviders} />
      <MarketNewsPanel tokens={tokens} intelligence={intelligence} />
      <FeaturedArticlesPanel tokens={tokens} intelligence={intelligence} />
    </div>
  );
}

/** Pennysia storefront connected to live market, meta, and CoinGecko intelligence APIs. */
export function Storefront() {
  const market = useResource("market", (api, signal) => api.market({ signal }));
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const intelligence = useMarketIntelligence();
  const reviewed = useMemo(() => enrichTokens(REVIEWED_TOKENS, market.data?.tokens), [market.data]);
  const expandedTokens = usePerpsEnrichedTokens(useExpandedCatalog(reviewed));

  return (
    <StorefrontView
      market={market.data ?? null}
      meta={meta.data ?? null}
      intelligence={intelligence}
      expandedTokens={expandedTokens}
    />
  );
}
