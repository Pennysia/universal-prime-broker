"use client";

import type { MarketSnapshot } from "@upb/core/contract/market";
import type { MetaView } from "@upb/core/contract/meta";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useMemo } from "react";
import { useResource } from "../../lib/api/useResource";
import { biggestMovers, enrichTokens, marketPulse } from "../../lib/market/catalog";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { CategoryCards } from "./CategoryCards";
import { Explore } from "./Explore";
import { BundleCards } from "./extras/BundleCards";
import { SectorIndexStrip } from "./extras/SectorIndexStrip";
import { FeaturedTokenCard } from "./FeaturedTokenCard";
import {
  BiggestMovesCard,
  FillAuditCard,
  LiquiditySourcesCard,
  MarketTodayCard,
} from "./HeroCards";
import { HeroCarousel } from "./HeroCarousel";
import { HeroFacts } from "./HeroFacts";
import { PromoShell } from "./PromoShell";
import styles from "./Storefront.module.css";
import { TrustSection } from "./TrustSection";

export interface StorefrontViewProps {
  readonly market: MarketSnapshot | null;
  readonly meta: MetaView | null;
}

/** Pure presentational storefront rendered from live market and metadata snapshots. */
export function StorefrontView({ market, meta }: StorefrontViewProps) {
  const tokens = useMemo(() => enrichTokens(REVIEWED_TOKENS, market?.tokens), [market]);
  const pulse = useMemo(() => marketPulse(tokens), [tokens]);
  const movers = useMemo(() => biggestMovers(tokens), [tokens]);
  const movesTone =
    pulse.weightedChange24h !== null && pulse.weightedChange24h < 0 ? "red" : "green";

  const slides = [
    {
      label: "Market today",
      promo: {
        tone: "blue" as const,
        lead: "Market today",
        note: "Listed Solana market, live",
        href: "/compare",
      },
      card: <MarketTodayCard pulse={pulse} />,
    },
    {
      label: "Biggest moves",
      promo: {
        tone: movesTone as "green" | "red",
        lead: "Biggest moves",
        note: "Today's 24h gainers & decliners",
        href: "/#explore",
      },
      card: <BiggestMovesCard movers={movers} />,
    },
    {
      label: "Featured token",
      promo: {
        tone: "violet" as const,
        lead: "Featured token",
        note: "Live price & 7-day trend",
        href: "/category/tokens",
      },
      card: <FeaturedTokenCard tokens={tokens} />,
    },
    {
      label: "Fill-Quality Audit",
      promo: {
        tone: "teal" as const,
        lead: "Fill-Quality Audit",
        note: "Score past swaps vs market candles",
        href: "/report",
      },
      card: <FillAuditCard />,
    },
    {
      label: `${PROVIDER_PROFILES.length} Liquidity Sources`,
      promo: {
        tone: "amber" as const,
        lead: `${PROVIDER_PROFILES.length} Liquidity Sources`,
        note: "Every provider quotes side by side",
        href: "/providers",
      },
      card: <LiquiditySourcesCard providers={meta?.providers ?? null} />,
    },
  ];

  return (
    <div className={styles["stack"]}>
      <section className={styles["heroBlock"]} aria-labelledby="hero-title">
        <h1 id="hero-title" className={styles["heroTitle"]}>
          Today&apos;s Stats
        </h1>
        <HeroFacts
          tokenCount={tokens.length}
          providerCount={PROVIDER_PROFILES.length}
          volume24h={pulse.totalVolume24h}
        />
        <HeroCarousel labels={slides.map((s) => s.label)} start={2}>
          {slides.map((slide) => (
            <PromoShell key={slide.label} promo={slide.promo}>
              {slide.card}
            </PromoShell>
          ))}
        </HeroCarousel>
      </section>

      <SectorIndexStrip tokens={tokens} />
      <CategoryCards tokens={tokens} />
      <BundleCards tokens={tokens} />
      <Explore tokens={tokens} />
      <TrustSection providerCount={PROVIDER_PROFILES.length} />
    </div>
  );
}

/** Pennysia storefront connected to live /api/v1/market and /api/v1/meta resources. */
export function Storefront() {
  const market = useResource("market", (api, signal) => api.market({ signal }));
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));

  return <StorefrontView market={market.data ?? null} meta={meta.data ?? null} />;
}
