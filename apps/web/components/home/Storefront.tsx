"use client";

import type { MarketSnapshot } from "@upb/core/contract/market";
import type { MetaView } from "@upb/core/contract/meta";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { biggestMovers, enrichTokens, marketPulse } from "../../lib/market/catalog";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { Explore } from "./Explore";
import { BundleCards } from "./extras/BundleCards";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import { HeroSpotlight } from "./HeroSpotlight";
import { MarketOverviewSection } from "./MarketOverviewSection";
import styles from "./Storefront.module.css";
import { TopDiscoverStrip } from "./TopDiscoverStrip";
import { TopEditorialStrip } from "./TopEditorialStrip";
import editorialStyles from "./TopEditorialStrip.module.css";
import { TrustSection } from "./TrustSection";

export interface StorefrontViewProps {
  readonly market: MarketSnapshot | null;
  readonly meta: MetaView | null;
  readonly intelligence?: HeroIntelligenceData | null;
}

const INTEL_CACHE_MS = 60_000;
let cachedIntel: { readonly data: HeroIntelligenceData; readonly fetchedAt: number } | null = null;
let intelInFlight: Promise<HeroIntelligenceData | null> | null = null;

function isIntelPayload(value: unknown): value is HeroIntelligenceData {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Record<string, unknown>;
  return Array.isArray(rec["gainers"]) && Array.isArray(rec["news"]);
}

function loadMarketIntelligence(): Promise<HeroIntelligenceData | null> {
  if (cachedIntel !== null && Date.now() - cachedIntel.fetchedAt < INTEL_CACHE_MS) {
    return Promise.resolve(cachedIntel.data);
  }
  if (intelInFlight !== null) return intelInFlight;
  intelInFlight = fetch("/api/v1/market/intelligence", {
    headers: { accept: "application/json" },
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const body: unknown = await res.json();
      if (!isIntelPayload(body)) return null;
      cachedIntel = { data: body, fetchedAt: Date.now() };
      return body;
    })
    .catch(() => null)
    .finally(() => {
      intelInFlight = null;
    });
  return intelInFlight;
}

function useMarketIntelligence(): HeroIntelligenceData | null {
  const [data, setData] = useState<HeroIntelligenceData | null>(() => cachedIntel?.data ?? null);
  useEffect(() => {
    let active = true;
    void loadMarketIntelligence().then((next) => {
      if (active && next !== null) setData(next);
    });
    return () => {
      active = false;
    };
  }, []);
  return data;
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
        <TopDiscoverStrip tokens={tokens} />
        <HeroSpotlight
          tokens={tokens}
          pulse={pulse}
          movers={movers}
          meta={meta}
          intelligence={intelligence}
        />
        <TopEditorialStrip tokens={tokens} intelligence={intelligence} />
      </div>
      <MarketOverviewSection tokens={tokens} />
      <BundleCards tokens={tokens} />
      <Explore tokens={tokens} />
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
