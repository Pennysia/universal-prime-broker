"use client";

import type { MarketSnapshot } from "@upb/core/contract/market";
import type { MetaView } from "@upb/core/contract/meta";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useMemo } from "react";
import { useResource } from "../../lib/api/useResource";
import { biggestMovers, enrichTokens, marketPulse } from "../../lib/market/catalog";
import { useMarketIntelligence } from "../../lib/market/intelligence-client";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { HeaderMarketStats } from "../shell/HeaderMarketStats";
import { Explore } from "./Explore";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import { HeroSpotlight } from "./HeroSpotlight";
import { MarketNewsPanel } from "./MarketNewsPanel";
import { MarketOverviewSection } from "./MarketOverviewSection";
import styles from "./Storefront.module.css";
import editorialStyles from "./TopEditorialStrip.module.css";
import { TrustSection } from "./TrustSection";

export interface StorefrontViewProps {
  readonly market: MarketSnapshot | null;
  readonly meta: MetaView | null;
  readonly intelligence?: HeroIntelligenceData | null;
}

/** Pure presentational storefront rendered from live market, metadata, and intelligence snapshots. */
export function StorefrontView({ market, meta, intelligence = null }: StorefrontViewProps) {
  const tokens = useMemo(() => enrichTokens(REVIEWED_TOKENS, market?.tokens), [market]);
  const pulse = useMemo(() => marketPulse(tokens), [tokens]);
  const movers = useMemo(() => biggestMovers(tokens), [tokens]);

  return (
    <div className={styles["stack"]}>
      <h1 className={styles["srOnly"]}>Pennysia — Solana Spot &amp; Perps Prime Broker</h1>
      <div className={editorialStyles["heroGroup"]}>
        <HeaderMarketStats initialData={intelligence} />
        <HeroSpotlight
          tokens={tokens}
          pulse={pulse}
          movers={movers}
          meta={meta}
          intelligence={intelligence}
          belowHealth={<MarketOverviewSection tokens={tokens} />}
        />
      </div>
      <Explore tokens={tokens} />
      <MarketNewsPanel tokens={tokens} intelligence={intelligence} />
      <TrustSection providerCount={PROVIDER_PROFILES.length} />
    </div>
  );
}

/** Pennysia storefront connected to live market, meta, and CoinGecko intelligence APIs. */
export function Storefront() {
  const market = useResource("market", (api, signal) => api.market({ signal }));
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const intelligence = useMarketIntelligence();

  return (
    <StorefrontView
      market={market.data ?? null}
      meta={meta.data ?? null}
      intelligence={intelligence}
    />
  );
}
