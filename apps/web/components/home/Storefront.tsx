"use client";

import type { MarketSnapshot } from "@upb/core/contract/market";
import type { MetaView, ProviderView } from "@upb/core/contract/meta";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { biggestMovers, enrichTokens, marketPulse } from "../../lib/market/catalog";
import { PROVIDER_PROFILES, providerPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ProviderLogo } from "../ui/ProviderLogo";
import { CategoryCards } from "./CategoryCards";
import { Explore } from "./Explore";
import { BundleCards } from "./extras/BundleCards";
import { FeaturedTokenCard } from "./FeaturedTokenCard";
import { BiggestMovesCard, CardFrame, MarketTodayCard, StatTiles } from "./HeroCards";
import cardStyles from "./HeroCards.module.css";
import { HeroCarousel } from "./HeroCarousel";
import { HeroFacts } from "./HeroFacts";
import { type HeroIntelligenceData, MarketNewsCard, TrendingPoolsCard } from "./HeroIntelCards";
import { MarketHealthPreview } from "./MarketHealthPreview";
import { PromoShell, type PromoTone } from "./PromoShell";
import styles from "./Storefront.module.css";
import { TrustSection } from "./TrustSection";

export interface StorefrontViewProps {
  readonly market: MarketSnapshot | null;
  readonly meta: MetaView | null;
  readonly intelligence?: HeroIntelligenceData | null;
}

const INTEL_CACHE_MS = 60_000;
const AUDIT_STATS = [
  ["Realized cost", "bps & USD"],
  ["Reference", "Market candles"],
  ["Access", "Read-only"],
] as const;
const VENUE_STATS = [
  ["Spot providers", `${PROVIDER_PROFILES.length}`],
  ["Direct AMMs", "12"],
  ["Perps venues", "3 · 199 mkts"],
] as const;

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

function marketDirectionTone(change24h: number | null): PromoTone {
  if (change24h === null || change24h === 0) return "blue";
  return change24h > 0 ? "green" : "red";
}

function LiquiditySourcesCard({
  providers,
}: {
  readonly providers: readonly ProviderView[] | null;
}) {
  const enabledMap = providers ? new Map(providers.map((p) => [p.id, p.enabled])) : null;
  const active = providers ? providers.filter((p) => p.enabled).length : null;
  const total = PROVIDER_PROFILES.length;
  return (
    <CardFrame
      id="hcard-sources"
      title="Liquidity & Perps"
      tag="Live"
      note="15 spot providers, 12 direct Solana AMMs & 3 perps venues (199 markets)."
      cta={["/providers", "All providers →"]}
      big={active !== null ? `${active}/${total}` : `${total} Spot`}
      sub={
        active !== null
          ? "active spot sources · 12 direct AMMs · 3 perps venues"
          : "spot providers · 12 direct AMMs · 3 perps venues"
      }
    >
      <ul className={cardStyles["providerGrid"]} aria-label="Integrated liquidity sources">
        {PROVIDER_PROFILES.map((p) => (
          <li key={p.id}>
            <Link
              href={providerPath(p.id)}
              className={cx(
                cardStyles["providerChip"],
                enabledMap?.get(p.id) === false && cardStyles["providerOff"],
              )}
              prefetch={false}
            >
              <ProviderLogo provider={p.id} label={p.name} size={20} />
              <span>{p.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      <StatTiles items={VENUE_STATS} />
    </CardFrame>
  );
}

function FillAuditCard() {
  return (
    <CardFrame
      id="hcard-audit"
      title="Fill-Quality Audit"
      tag="Live"
      note="No wallet connection required. Missing candles stay unscored."
      cta={["/report", "Audit a wallet →"]}
      big="bps & USD"
      sub="realized execution cost per historical swap"
    >
      <p className={cardStyles["body"]}>
        Paste any Solana wallet address to score past swaps against historical market candles in
        basis points and dollars, with explicit uncertainty bands and fail-closed checks.
      </p>
      <StatTiles items={AUDIT_STATS} />
    </CardFrame>
  );
}

/** Pure presentational storefront rendered from live market, metadata, and intelligence snapshots. */
export function StorefrontView({ market, meta, intelligence = null }: StorefrontViewProps) {
  const tokens = useMemo(() => enrichTokens(REVIEWED_TOKENS, market?.tokens), [market]);
  const pulse = useMemo(() => marketPulse(tokens), [tokens]);
  const movers = useMemo(() => biggestMovers(tokens), [tokens]);
  const directionTone = marketDirectionTone(
    intelligence?.global?.marketCapChange24hPct ?? pulse.weightedChange24h,
  );

  const slides = [
    {
      label: "Featured token",
      promo: {
        tone: "blue" as const,
        lead: "Trending now",
        note: "Live price & 7-day trend",
        href: "/category/token",
      },
      card: <FeaturedTokenCard tokens={tokens} />,
    },
    {
      label: "Top gainers & losers",
      promo: {
        tone: directionTone,
        lead: "On the move",
        note: "Solana & CoinGecko 24h leaders",
        href: "/markets#movers",
      },
      card: <BiggestMovesCard movers={movers} intelligence={intelligence} />,
    },
    {
      label: "Market pulse & sentiment",
      promo: {
        tone: directionTone,
        lead: "Market pulse",
        note: "Global macro, SOL sentiment & breadth",
        href: "/markets",
      },
      card: <MarketTodayCard pulse={pulse} tokens={tokens} intelligence={intelligence} />,
    },
    {
      label: "Trending & Solana pools",
      promo: {
        tone: "orange" as const,
        lead: "Trending & pools",
        note: "CoinGecko trending & Solana DEX pools",
        href: "/markets#trending",
      },
      card: <TrendingPoolsCard intelligence={intelligence} />,
    },
    {
      label: "Market news",
      promo: {
        tone: "amber" as const,
        lead: "Market news",
        note: "Latest crypto headlines, live",
        href: "/markets#news",
      },
      card: <MarketNewsCard intelligence={intelligence} />,
    },
    {
      label: "Liquidity & Perps",
      promo: {
        tone: "violet" as const,
        lead: "Sources compete",
        note: "15 Spot · 12 Direct AMMs · 3 Perps venues",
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

      <MarketHealthPreview />
      <CategoryCards tokens={tokens} />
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
