"use client";

import { isAddress } from "@upb/core/model/amount";
import Link from "next/link";
import type { EnrichedToken } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import {
  formatFundingHourlyBps,
  fundingRegimeLabel,
  type SectorFundingRegime,
  type SectorRotationWire,
} from "../markets/macro-regime-types";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { BundleBuyCard } from "./BundleBuyCard";
import rotStyles from "./ExploreBundlesRotation.module.css";
import styles from "./pages.module.css";
import { COMPARE_MAX } from "./query-params";

export interface CategoryBundleCardProps {
  readonly anchor: string;
  readonly title: string;
  readonly about: string;
  readonly tokens: readonly EnrichedToken[];
  readonly rotation?: SectorRotationWire | null;
}

function fundingToneClass(regime: SectorFundingRegime): string {
  if (regime === "crowded_long") return rotStyles["fundingCrowded"] ?? "";
  if (regime === "negative_carry") return rotStyles["fundingNegative"] ?? "";
  if (regime === "neutral") return rotStyles["fundingNeutral"] ?? "";
  return rotStyles["fundingSpot"] ?? "";
}

/**
 * Anchorable equal-weight basket card on `/explore?tab=bundles` & `/category/[slug]`,
 * enriched with Catalyst-to-Flow sector rotation badges (`Trending Now`, catalyst headline,
 * Sector Perp Funding regime) and verified-mint-gated `"Buy Sector Basket"` checkout.
 */
export function CategoryBundleCard({
  anchor,
  title,
  about,
  tokens,
  rotation = null,
}: CategoryBundleCardProps) {
  if (tokens.length < 2) return null;

  const verifiedTokens = tokens.filter((t) => t.verified !== false && isAddress(t.mint));
  const canBuySectorBasket = verifiedTokens.length >= 2;

  const compareSymbols = tokens
    .slice(0, COMPARE_MAX)
    .map((t) => t.symbol)
    .join(",");
  const compareHref = `/compare?tokens=${encodeURIComponent(compareSymbols)}`;
  const tradeHref = tokenPath(tokens[0]?.symbol ?? "SOL");
  const headingId = `${anchor}-heading`;

  const fundingLabel = rotation !== null ? fundingRegimeLabel(rotation.fundingRegime) : null;
  const fundingDetail =
    rotation !== null && rotation.avgFundingHourlyBps !== null
      ? formatFundingHourlyBps(rotation.avgFundingHourlyBps)
      : null;

  return (
    <section id={anchor} className={styles["bundleCard"]} aria-labelledby={headingId}>
      <div className={styles["bundleHead"]}>
        <div className={styles["bundleCopy"]}>
          <div className={styles["titleRow"]}>
            <h2 id={headingId} className={styles["bundleTitle"]}>
              {title}
            </h2>
            <span className={styles["countPill"]}>{tokens.length} tokens · equal weight</span>
            {rotation !== null ? (
              <div className={rotStyles["signalRow"]}>
                {rotation.trending ? (
                  <span className={rotStyles["trendingPill"]}>Trending Now</span>
                ) : null}
                {fundingLabel !== null ? (
                  <span
                    className={cx(
                      rotStyles["fundingPill"],
                      fundingToneClass(rotation.fundingRegime),
                    )}
                    title="Sector Perp Funding regime"
                  >
                    <span>{fundingLabel}</span>
                    {fundingDetail !== null ? <span>· {fundingDetail}</span> : null}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          <p className={styles["bundleAbout"]}>{about}</p>
        </div>
        <div className={styles["bundleActions"]}>
          <Link href={compareHref} className={styles["ghostLink"]}>
            Compare basket
          </Link>
          <Link href={tradeHref} className={styles["ghostLink"]}>
            Trade single →
          </Link>
        </div>
      </div>

      {rotation?.catalystHeadline !== null && rotation?.catalystHeadline !== undefined ? (
        <p className={rotStyles["catalystBar"]}>
          <span className={rotStyles["catalystTag"]}>Catalyst</span>
          <span className={rotStyles["catalystText"]}>{rotation.catalystHeadline}</span>
        </p>
      ) : null}

      <ul className={styles["bundleTokens"]} aria-label={`${title} constituents`}>
        {tokens.map((token) => (
          <li key={token.mint}>
            <Link href={tokenPath(token.symbol)} className={styles["bundleToken"]}>
              <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={20} />
              <span className={styles["bundleTokenSym"]}>{token.symbol}</span>
              <ChangeBadge value={token.change24hPct} variant="arrow" />
            </Link>
          </li>
        ))}
      </ul>

      {canBuySectorBasket ? (
        <div className={rotStyles["basketSection"]}>
          <p className={rotStyles["basketLabel"]}>Buy Sector Basket</p>
          <BundleBuyCard title={title} tokens={verifiedTokens} />
        </div>
      ) : (
        <p className={rotStyles["basketUnavailable"]}>
          Basket checkout requires at least 2 verified Solana mints.
        </p>
      )}
    </section>
  );
}
