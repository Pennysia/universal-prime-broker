import Link from "next/link";
import type { EnrichedToken } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import { TokenLogo } from "../../ui/TokenLogo";
import { ChangeBadge } from "../../visuals/Change";
import { DotSpark } from "../../visuals/DotSpark";
import { CardRail } from "./CardRail";
import styles from "./Extras.module.css";

export interface BundleAllocation {
  readonly symbol: string;
  readonly weightPct: number;
}

export interface BundleDefinition {
  readonly id:
    | "solana-core"
    | "defi-stack"
    | "ecosystem-movers"
    | "solana-leaders"
    | "staking-defi"
    | "meme-momentum";
  readonly title: string;
  readonly summary: string;
  readonly allocations: readonly BundleAllocation[];
}

export const CURATED_BUNDLES: readonly BundleDefinition[] = [
  {
    id: "solana-core",
    title: "Solana Core",
    summary: "Native SOL, liquid staking yield, and dollar settlement liquidity.",
    allocations: [
      { symbol: "SOL", weightPct: 50 },
      { symbol: "USDC", weightPct: 25 },
      { symbol: "mSOL", weightPct: 25 },
    ],
  },
  {
    id: "defi-stack",
    title: "DeFi Stack",
    summary: "Leading Solana routing, AMM liquidity, MEV staking, and oracle tokens.",
    allocations: [
      { symbol: "JUP", weightPct: 30 },
      { symbol: "RAY", weightPct: 25 },
      { symbol: "JTO", weightPct: 25 },
      { symbol: "PYTH", weightPct: 20 },
    ],
  },
  {
    id: "ecosystem-movers",
    title: "Ecosystem Movers",
    summary: "High-turnover Solana community tokens with deep spot pools.",
    allocations: [
      { symbol: "BONK", weightPct: 50 },
      { symbol: "WIF", weightPct: 50 },
    ],
  },
  {
    id: "solana-leaders",
    title: "Solana Leaders",
    summary: "Five flagship Solana ecosystem tokens across L1, DEX, staking, and oracles.",
    allocations: [
      { symbol: "JUP", weightPct: 20 },
      { symbol: "RAY", weightPct: 20 },
      { symbol: "SOL", weightPct: 20 },
      { symbol: "JTO", weightPct: 20 },
      { symbol: "PYTH", weightPct: 20 },
    ],
  },
  {
    id: "staking-defi",
    title: "Staking & Yield",
    summary: "Liquid staked SOL paired with MEV infrastructure and routing governance.",
    allocations: [
      { symbol: "mSOL", weightPct: 34 },
      { symbol: "SOL", weightPct: 33 },
      { symbol: "JTO", weightPct: 33 },
    ],
  },
  {
    id: "meme-momentum",
    title: "Meme & Momentum",
    summary: "Top Solana community tokens balanced alongside SOL and JUP.",
    allocations: [
      { symbol: "BONK", weightPct: 25 },
      { symbol: "SOL", weightPct: 25 },
      { symbol: "WIF", weightPct: 25 },
      { symbol: "JUP", weightPct: 25 },
    ],
  },
];

export interface ResolvedBundleConstituent {
  readonly symbol: string;
  readonly weightPct: number;
  readonly token: EnrichedToken | null;
}

export interface BundleSummary extends BundleDefinition {
  readonly constituents: readonly ResolvedBundleConstituent[];
  readonly change24hPct: number | null;
  readonly spark24h: readonly number[] | null;
  readonly compareHref: string;
  readonly swapHref: string;
}

const isFiniteNum = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Formats token symbols as "A, B and C" for screen-reader descriptions. */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * Computes logo diameter by distance from center: 60px at center, tapering to 47px and 35px
 * so constituent rows share one consistent visual scale across every bundle card.
 */
export function logoSize(index: number, count: number): number {
  return Math.round(0.786 * Math.max(44, 76 - 16 * Math.abs(index - (count - 1) / 2)));
}

function logoSizeClass(px: number): string {
  if (px >= 57) return "art60";
  if (px >= 50) return "art53";
  if (px >= 44) return "art47";
  if (px >= 38) return "art41";
  return "art35";
}

/** Builds the /compare deep link for a bundle's constituent symbols. */
export function bundleCompareHref(symbols: readonly string[]): string {
  return `/compare?tokens=${symbols.map((symbol) => encodeURIComponent(symbol)).join(",")}`;
}

function weightedBasketSpark(
  constituents: readonly ResolvedBundleConstituent[],
): readonly number[] | null {
  const active = constituents.filter(
    (
      c,
    ): c is ResolvedBundleConstituent & {
      readonly token: EnrichedToken & { readonly sparkline24h: readonly number[] };
    } => {
      const spark = c.token?.sparkline24h;
      return (
        spark !== null &&
        spark !== undefined &&
        spark.length >= 2 &&
        isFiniteNum(spark[0]) &&
        spark[0] > 0
      );
    },
  );
  if (active.length < 2) return null;

  const len = Math.min(...active.map((c) => c.token.sparkline24h.length));
  const totalWeight = active.reduce((acc, c) => acc + c.weightPct, 0);
  if (totalWeight <= 0) return null;

  return Array.from({ length: len }, (_, idx) => {
    let weighted = 0;
    for (const item of active) {
      const series = item.token.sparkline24h;
      const offset = series.length - len;
      const start = series[offset] ?? 1;
      const point = series[offset + idx] ?? start;
      weighted += item.weightPct * ((point / start) * 100);
    }
    return weighted / totalWeight;
  });
}

/** Enriches curated bundles with live allocation-weighted 24h performance and trend sparklines. */
export function buildBundles(tokens: readonly EnrichedToken[]): readonly BundleSummary[] {
  const bySymbol = new Map<string, EnrichedToken>();
  for (const token of tokens) {
    bySymbol.set(token.symbol.toUpperCase(), token);
  }

  return CURATED_BUNDLES.map((bundle) => {
    const constituents: ResolvedBundleConstituent[] = bundle.allocations.map((alloc) => ({
      symbol: alloc.symbol,
      weightPct: alloc.weightPct,
      token: bySymbol.get(alloc.symbol.toUpperCase()) ?? null,
    }));

    let weightedChange = 0;
    let weightSum = 0;
    for (const item of constituents) {
      const change = item.token?.change24hPct;
      if (!isFiniteNum(change)) continue;
      weightedChange += change * item.weightPct;
      weightSum += item.weightPct;
    }

    return {
      ...bundle,
      constituents,
      change24hPct: weightSum > 0 ? weightedChange / weightSum : null,
      spark24h: weightedBasketSpark(constituents),
      compareHref: bundleCompareHref(bundle.allocations.map((a) => a.symbol)),
      swapHref: "/swap",
    };
  });
}

export interface BundleCardsProps {
  readonly tokens: readonly EnrichedToken[];
}

/** "Bundles." horizontal rail of single-link basket cards with graduated logo shelf and See bundle cue. */
export function BundleCards({ tokens }: BundleCardsProps) {
  const bundles = buildBundles(tokens);

  return (
    <CardRail
      id="rail-bundles"
      title="Bundles."
      lead="A whole basket in one checkout."
      noun="bundles"
      listLabel="Curated Bundles"
    >
      {bundles.map((bundle) => (
        <li key={bundle.id} className={styles["bundleItem"]}>
          <Link href={bundle.compareHref} prefetch={false} className={styles["bcard"]}>
            <span className={styles["bcardHead"]}>
              <span className={styles["bcardTitle"]}>{bundle.title}</span>
              <span className={styles["bcardCount"]}>{bundle.constituents.length} tokens</span>
            </span>

            <span className={styles["bcardPerf"]}>
              <span className={styles["bcardBig"]}>
                <ChangeBadge value={bundle.change24hPct} variant="arrow" />
              </span>
              <span className={styles["bcardPerfSub"]}>24h</span>
            </span>

            <DotSpark
              values={bundle.spark24h}
              change={bundle.change24hPct}
              size="mini"
              className={styles["bcardSpark"] ?? ""}
              label={`${bundle.title} 24-hour basket trend`}
            />

            <span className={styles["bcardArt"]} aria-hidden="true">
              {bundle.constituents.map((item, idx) => {
                const px = logoSize(idx, bundle.constituents.length);
                return (
                  <span
                    key={item.symbol}
                    className={cx(styles["bcardBadge"], styles[logoSizeClass(px)])}
                  >
                    <TokenLogo
                      url={item.token?.logoUrl ?? null}
                      mint={item.token?.mint ?? null}
                      symbol={item.symbol}
                      size={44}
                    />
                  </span>
                );
              })}
            </span>

            <span className={styles["srOnly"]}>
              {listNames(bundle.constituents.map((c) => c.symbol))}
            </span>

            <span className={styles["bcardFoot"]}>
              <span className={styles["bcardCta"]}>See bundle ›</span>
            </span>
          </Link>
        </li>
      ))}
    </CardRail>
  );
}
