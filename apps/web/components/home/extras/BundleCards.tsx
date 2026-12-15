import Link from "next/link";
import { type EnrichedToken, TOKEN_CATEGORIES } from "../../../lib/market/catalog";
import { tokenPath } from "../../../lib/providers/catalog";
import { cx } from "../../../lib/ui/cx";
import { TokenLogo } from "../../ui/TokenLogo";
import { ChangeBadge } from "../../visuals/Change";
import { DotSpark } from "../../visuals/DotSpark";
import { CardRail } from "./CardRail";
import styles from "./Extras.module.css";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BUNDLE_SIZE = 5;

export const MAG7_SYMBOLS = [
  "AAPLx",
  "MSFTx",
  "GOOGLx",
  "AMZNx",
  "NVDAx",
  "METAx",
  "TSLAx",
] as const;

export interface BundleSummary {
  readonly id: string;
  readonly title: string;
  readonly href: string;
  readonly compareHref: string;
  readonly swapHref: string;
  readonly members: readonly EnrichedToken[];
  readonly change24hPct: number | null;
  readonly spark24h: readonly number[] | null;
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

/** Equal-weight average 24h change across bundle members that have a known 24h change. */
export function basketChange(members: readonly EnrichedToken[]): number | null {
  let sum = 0;
  let count = 0;
  for (const token of members) {
    if (!isFiniteNum(token.change24hPct)) continue;
    sum += token.change24hPct;
    count += 1;
  }
  return count > 0 ? sum / count : null;
}

/** Equal-weight rebased 24h index across bundle members; null without at least two histories. */
export function basketIndex(members: readonly EnrichedToken[]): readonly number[] | null {
  const active = members.filter(
    (t): t is EnrichedToken & { readonly sparkline24h: readonly number[] } => {
      const s = t.sparkline24h;
      return s !== null && s.length >= 2 && isFiniteNum(s[0]) && s[0] > 0;
    },
  );
  if (active.length < 2) return null;

  const len = Math.min(...active.map((t) => t.sparkline24h.length));
  return Array.from({ length: len }, (_, idx) => {
    let sum = 0;
    for (const token of active) {
      const series = token.sparkline24h;
      const offset = series.length - len;
      const start = series[offset] ?? 1;
      const point = series[offset + idx] ?? start;
      sum += (point / start) * 100;
    }
    return sum / active.length;
  });
}

function pickMag7(tokens: readonly EnrichedToken[]): readonly EnrichedToken[] {
  const bySymbol = new Map(tokens.map((t) => [t.symbol.toUpperCase(), t]));
  const picked: EnrichedToken[] = [];
  for (const symbol of MAG7_SYMBOLS) {
    const token = bySymbol.get(symbol.toUpperCase());
    if (token !== undefined) picked.push(token);
  }
  return picked.length === MAG7_SYMBOLS.length ? picked : [];
}

function pickCategoryBasket(members: readonly EnrichedToken[]): readonly EnrichedToken[] {
  const eligible = members.filter((t) => t.mint !== USDC_MINT);
  const priced = eligible.some((t) => isFiniteNum(t.marketCapUsd) && t.marketCapUsd > 0);
  const ordered = priced
    ? [...eligible].sort((a, b) => (b.marketCapUsd ?? -1) - (a.marketCapUsd ?? -1))
    : eligible;
  return ordered.slice(0, BUNDLE_SIZE);
}

/** Builds the Mag 7 bundle followed by equal-weight top-5 baskets per non-stable category. */
export function buildBundles(tokens: readonly EnrichedToken[]): readonly BundleSummary[] {
  const mag7 = pickMag7(tokens);
  const raw = [
    ...(mag7.length > 0
      ? [
          {
            id: "mag7",
            title: "Mag 7 bundle",
            href: "/explore?tab=bundles#bundle-mag7",
            members: mag7,
          },
        ]
      : []),
    ...TOKEN_CATEGORIES.filter((cat) => cat.id !== "stable").map((cat) => ({
      id: cat.id,
      title: `${cat.label} bundle`,
      href: `/explore?tab=bundles#bundle-${cat.id}`,
      members: pickCategoryBasket(tokens.filter((t) => t.category === cat.id)),
    })),
  ].filter((entry) => entry.members.length >= 2);

  return raw.map((entry) => ({
    id: entry.id,
    title: entry.title,
    href: entry.href,
    compareHref: bundleCompareHref(entry.members.map((m) => m.symbol)),
    swapHref: tokenPath(entry.members[0]?.symbol ?? "SOL"),
    members: entry.members,
    change24hPct: basketChange(entry.members),
    spark24h: basketIndex(entry.members),
  }));
}

export interface BundleCardsProps {
  readonly tokens: readonly EnrichedToken[];
  /** Render as horizontal scrolling rail (default) or 3x2 desktop grid inside MarketOverviewSection. */
  readonly layout?: "rail" | "grid";
}

function BundleCardItem({
  bundle,
  itemClass,
}: {
  readonly bundle: BundleSummary;
  readonly itemClass: string | undefined;
}) {
  return (
    <li className={itemClass}>
      <Link href={bundle.href} prefetch={false} className={styles["bcard"]}>
        <span className={styles["bcardHead"]}>
          <span className={styles["bcardTitle"]}>{bundle.title}</span>
          <span className={styles["bcardCount"]}>{bundle.members.length} tokens</span>
        </span>

        <span className={styles["bcardPerf"]}>
          <span className={styles["bcardBig"]}>
            <ChangeBadge value={bundle.change24hPct} variant="arrow" />
          </span>
          <span className={styles["bcardPerfSub"]}>24 Hours price</span>
        </span>

        <DotSpark
          values={bundle.spark24h}
          change={bundle.change24hPct}
          size="card"
          className={styles["bcardSpark"] ?? ""}
          label={`${bundle.title} 24-hour basket trend`}
        />

        <span className={styles["bcardArt"]} aria-hidden="true">
          {bundle.members.map((token, idx) => {
            const px = logoSize(idx, bundle.members.length);
            return (
              <span
                key={token.mint}
                className={cx(styles["bcardBadge"], styles[logoSizeClass(px)])}
              >
                <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={44} />
              </span>
            );
          })}
        </span>

        <span className={styles["srOnly"]}>{listNames(bundle.members.map((m) => m.symbol))}</span>

        <span className={styles["bcardFoot"]}>
          <span className={styles["bcardCta"]}>See bundle ›</span>
        </span>
      </Link>
    </li>
  );
}

/** "Bundles." rail or 3x2 grid of single-link basket cards with graduated logo shelf and See bundle cue. */
export function BundleCards({ tokens, layout = "rail" }: BundleCardsProps) {
  const bundles = buildBundles(tokens);
  if (bundles.length === 0) return null;

  if (layout === "grid") {
    return (
      <div className={styles["bundleGridWrap"]}>
        <div className={styles["bundleGridHead"]}>
          <h2 id="bundles-heading" className={styles["railTitle"]}>
            Bundles. <span className={styles["railLead"]}>A whole basket in one checkout.</span>
          </h2>
        </div>
        <ul className={styles["bundleGrid"]} aria-label="Curated Bundles">
          {bundles.slice(0, 6).map((bundle) => (
            <BundleCardItem key={bundle.id} bundle={bundle} itemClass={styles["bundleGridItem"]} />
          ))}
        </ul>
      </div>
    );
  }

  return (
    <CardRail
      id="rail-bundles"
      title="Bundles."
      lead="A whole basket in one checkout."
      noun="bundles"
      listLabel="Curated Bundles"
    >
      {bundles.map((bundle) => (
        <BundleCardItem key={bundle.id} bundle={bundle} itemClass={styles["bundleItem"]} />
      ))}
    </CardRail>
  );
}
