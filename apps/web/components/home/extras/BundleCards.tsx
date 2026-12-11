import Link from "next/link";
import type { EnrichedToken } from "../../../lib/market/catalog";
import { tokenPath } from "../../../lib/providers/catalog";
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
  readonly id: "solana-core" | "defi-stack" | "ecosystem-movers";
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

/** Builds the /compare deep link for a bundle's constituent symbols. */
export function bundleCompareHref(symbols: readonly string[]): string {
  return `/compare?tokens=${symbols.map((symbol) => encodeURIComponent(symbol)).join(",")}`;
}

/** Scales constituent logos so the middle token stands tallest, tapering smoothly to the edges. */
function artLogoSize(index: number, count: number): 32 | 40 | 44 {
  const dist = Math.abs(index - (count - 1) / 2);
  if (dist < 0.6) return 44;
  if (dist < 1.3) return 40;
  return 32;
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

/** Curated Solana token baskets rendered in a horizontal CardRail with Compare and Swap links. */
export function BundleCards({ tokens }: BundleCardsProps) {
  const bundles = buildBundles(tokens);

  return (
    <CardRail
      id="curated-bundles"
      title="Curated Bundles."
      lead="Compare Solana themes side by side."
      noun="bundles"
      foot="Allocation weights reflect illustrative Solana baskets; compare live performance or swap constituents directly."
    >
      {bundles.map((bundle) => (
        <li key={bundle.id} className={styles["bundleItem"]}>
          <article className={styles["bundleCard"]}>
            <div className={styles["bundleHead"]}>
              <h3 className={styles["bundleTitle"]}>{bundle.title}</h3>
              <span className={styles["bundleCountPill"]}>{bundle.constituents.length} tokens</span>
            </div>

            <div className={styles["bundlePerf"]}>
              <span className={styles["bundleBig"]}>
                <ChangeBadge value={bundle.change24hPct} variant="arrow" />
              </span>
              <span className={styles["bundlePerfSub"]}>24h</span>
            </div>

            <p className={styles["bundleSummary"]}>{bundle.summary}</p>

            <div className={styles["bundleSparkWrap"]}>
              <DotSpark
                values={bundle.spark24h}
                change={bundle.change24hPct}
                size="mini"
                className={styles["bundleSpark"] ?? ""}
                label={`${bundle.title} 24-hour basket trend`}
              />
            </div>

            <div className={styles["bundleArt"]} aria-hidden="true">
              {bundle.constituents.map((item, idx) => (
                <span key={item.symbol} className={styles["artBadge"]}>
                  <TokenLogo
                    url={item.token?.logoUrl ?? null}
                    mint={item.token?.mint ?? null}
                    symbol={item.symbol}
                    size={artLogoSize(idx, bundle.constituents.length)}
                  />
                </span>
              ))}
            </div>

            <ul className={styles["allocList"]} aria-label={`${bundle.title} allocations`}>
              {bundle.constituents.map((item) => (
                <li key={item.symbol}>
                  <Link
                    href={tokenPath(item.symbol)}
                    className={styles["allocChip"]}
                    prefetch={false}
                  >
                    <span>{item.symbol}</span>
                    <span className={styles["allocWeight"]}>{item.weightPct}%</span>
                  </Link>
                </li>
              ))}
            </ul>

            <div className={styles["bundleActions"]}>
              <Link href={bundle.compareHref} className={styles["bundlePrimary"]} prefetch={false}>
                Compare basket
              </Link>
              <Link href={bundle.swapHref} className={styles["bundleSecondary"]} prefetch={false}>
                Swap ›
              </Link>
            </div>
          </article>
        </li>
      ))}
    </CardRail>
  );
}
