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
import { FeaturedTokenCard } from "./FeaturedTokenCard";
import {
  BiggestMovesCard,
  FillAuditCard,
  LiquiditySourcesCard,
  MarketTodayCard,
} from "./HeroCards";
import { HeroCarousel } from "./HeroCarousel";
import { HeroFacts } from "./HeroFacts";
import { PromoShell, type PromoTone } from "./PromoShell";
import styles from "./Storefront.module.css";
import { TrustSection } from "./TrustSection";

export interface StorefrontViewProps {
  readonly market: MarketSnapshot | null;
  readonly meta: MetaView | null;
}

function marketDirectionTone(change24h: number | null): PromoTone {
  if (change24h === null || change24h === 0) return "blue";
  return change24h > 0 ? "green" : "red";
}

/** Pure presentational storefront rendered from live market and metadata snapshots. */
export function StorefrontView({ market, meta }: StorefrontViewProps) {
  const tokens = useMemo(() => enrichTokens(REVIEWED_TOKENS, market?.tokens), [market]);
  const pulse = useMemo(() => marketPulse(tokens), [tokens]);
  const movers = useMemo(() => biggestMovers(tokens), [tokens]);
  const directionTone = marketDirectionTone(pulse.weightedChange24h);

  const slides = [
    {
      label: "Market today",
      promo: {
        tone: directionTone,
        lead: "Market pulse",
        note: "The whole market, live",
        href: "/compare",
      },
      card: <MarketTodayCard pulse={pulse} tokens={tokens} />,
    },
    {
      label: "Biggest moves",
      promo: {
        tone: directionTone,
        lead: "On the move",
        note: "Today's biggest swings",
        href: "/#explore",
      },
      card: <BiggestMovesCard movers={movers} />,
    },
    {
      label: "Featured token",
      promo: {
        tone: "blue" as const,
        lead: "Trending now",
        note: "Live price & 7-day trend",
        href: "/category/tokens",
      },
      card: <FeaturedTokenCard tokens={tokens} />,
    },
    {
      label: `${PROVIDER_PROFILES.length} Liquidity Sources`,
      promo: {
        tone: "violet" as const,
        lead: "Sources compete",
        note: "Every provider quotes side by side",
        href: "/providers",
      },
      card: <LiquiditySourcesCard providers={meta?.providers ?? null} />,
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
