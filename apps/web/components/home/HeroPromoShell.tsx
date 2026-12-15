import Link from "next/link";
import type { ReactNode } from "react";
import type { EnrichedToken, MarketPulse } from "../../lib/market/catalog";
import { PROVIDER_PROFILES, tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import styles from "./HeroPromoShell.module.css";

export type PromoTone = "blue" | "green" | "violet" | "teal" | "red" | "orange" | "amber";

export interface HeroPromoMeta {
  readonly tone: PromoTone;
  readonly headline: string;
  readonly description: string;
  readonly href: string;
}

const TONE_CLASS: Record<PromoTone, string> = {
  blue: styles["toneBlue"] ?? "",
  green: styles["toneGreen"] ?? "",
  violet: styles["toneViolet"] ?? "",
  teal: styles["toneTeal"] ?? "",
  red: styles["toneRed"] ?? "",
  orange: styles["toneOrange"] ?? "",
  amber: styles["toneAmber"] ?? "",
};

function marketDirectionTone(
  pulse: MarketPulse,
  intelligence: HeroIntelligenceData | null,
  fallback: PromoTone,
): PromoTone {
  const capChg = intelligence?.global?.marketCapChange24hPct ?? null;
  if (capChg !== null && Number.isFinite(capChg)) {
    if (capChg > 0) return "green";
    if (capChg < 0) return "red";
  }
  if (pulse.upCount > pulse.downCount) return "green";
  if (pulse.downCount > pulse.upCount) return "red";
  return fallback;
}

/** Resolves the 6 content-driven coloured promo shells matching HERO_SLIDE_LABELS order. */
export function resolveHeroPromos(
  tokens: readonly EnrichedToken[],
  pulse: MarketPulse,
  intelligence: HeroIntelligenceData | null,
): readonly [
  HeroPromoMeta,
  HeroPromoMeta,
  HeroPromoMeta,
  HeroPromoMeta,
  HeroPromoMeta,
  HeroPromoMeta,
] {
  const featured =
    tokens.find((t) => t.category !== "stable" && t.marketCapUsd !== null) ?? tokens[0];
  const featuredHref = featured ? tokenPath(featured.symbol) : "/explore?tab=markets";
  const pulseTone = marketDirectionTone(pulse, intelligence, "blue");
  const moversTone = marketDirectionTone(pulse, intelligence, "amber");

  return [
    {
      tone: pulseTone,
      headline: "Market pulse",
      description: "Live Solana & global crypto snapshot",
      href: "/explore?tab=markets",
    },
    {
      tone: "blue",
      headline: "Featured token",
      description: "Spotlight market with live routing",
      href: featuredHref,
    },
    {
      tone: moversTone,
      headline: "Top movers",
      description: "Biggest 24h gainers & losers",
      href: "/explore?tab=rankings#gainers",
    },
    {
      tone: "teal",
      headline: "Trending & pools",
      description: "Active Solana on-chain liquidity",
      href: "/explore?tab=rankings#trending",
    },
    {
      tone: "orange",
      headline: "Market news",
      description: "Live crypto headlines & briefings",
      href: "/explore?tab=markets&section=news",
    },
    {
      tone: "violet",
      headline: "Liquidity & Perps",
      description: `${PROVIDER_PROFILES.length} competing routing sources`,
      href: "/explore?tab=providers",
    },
  ];
}

export interface HeroPromoShellProps {
  readonly promo: HeroPromoMeta;
  readonly peek?: boolean;
  readonly children: ReactNode;
}

/** Solid Apple-contrast coloured shell wrapping each hero spotlight card with a top promo strip. */
export function HeroPromoShell({ promo, peek = false, children }: HeroPromoShellProps) {
  return (
    <div className={cx(styles["shell"], TONE_CLASS[promo.tone])} data-promo-tone={promo.tone}>
      <div className={styles["strip"]}>
        <div className={styles["stripLeft"]}>
          <span className={styles["stripTitle"]}>{promo.headline}</span>
          <span className={styles["stripRule"]} aria-hidden="true" />
          <span className={styles["stripDesc"]}>{promo.description}</span>
        </div>
        {peek ? (
          <span className={styles["stripCta"]} aria-hidden="true">
            See more ›
          </span>
        ) : (
          <Link href={promo.href} className={styles["stripCta"]} prefetch={false}>
            See more ›
          </Link>
        )}
      </div>
      <div className={styles["inner"]}>{children}</div>
    </div>
  );
}
