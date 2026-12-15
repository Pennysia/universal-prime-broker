"use client";

import { useMemo } from "react";
import {
  categoryIndex,
  type EnrichedToken,
  formatCompact,
  marketPulse,
  TOKEN_CATEGORIES,
} from "../../lib/market/catalog";
import { ChangeBadge } from "../visuals/Change";
import { CategoryBundleCard } from "./CategoryBundleCard";
import { pickCategoryBundle, pickMag7Bundle } from "./category-slugs";
import styles from "./ExplorePage.module.css";
import type { ExploreCategoryFilter } from "./explore-page-logic";

export interface ExploreCategoryStatsProps {
  readonly category: ExploreCategoryFilter;
  readonly allTokens: readonly EnrichedToken[];
  readonly matchingTokens: readonly EnrichedToken[];
}

/**
 * Compact 4-figure category status bar rendered on `/explore` directly underneath the
 * category tabs and above the token grid/list, plus anchorable bundle cards per category.
 */
export function ExploreCategoryStats({
  category,
  allTokens,
  matchingTokens,
}: ExploreCategoryStatsProps) {
  const pulse = useMemo(() => marketPulse(matchingTokens), [matchingTokens]);
  const meta = useMemo(
    () => (category === "all" ? null : (TOKEN_CATEGORIES.find((c) => c.id === category) ?? null)),
    [category],
  );
  const isStable = category === "stable";

  const move24h = useMemo(() => {
    if (isStable) return null;
    if (category !== "all") return categoryIndex(allTokens, category).change24h;
    return pulse.weightedChange24h;
  }, [allTokens, category, isStable, pulse.weightedChange24h]);

  const mag7Tokens = useMemo(
    () => (category === "stock" ? pickMag7Bundle(matchingTokens) : []),
    [category, matchingTokens],
  );
  const bundleTokens = useMemo(
    () => (category !== "all" && !isStable ? pickCategoryBundle(matchingTokens) : []),
    [category, isStable, matchingTokens],
  );

  return (
    <div className={styles["catOverview"]}>
      <dl className={styles["catStats"]} aria-label="Category figures">
        <div className={styles["catStat"]}>
          <dt>Combined market cap</dt>
          <dd className={styles["catStatVal"]}>{formatCompact(pulse.totalMarketCap)}</dd>
          <dd className={styles["catStatNote"]}>
            {isStable ? "Listed stablecoins (by supply)" : "Sum of priced tokens"}
          </dd>
        </div>
        <div className={styles["catStat"]}>
          <dt>24h volume</dt>
          <dd className={styles["catStatVal"]}>{formatCompact(pulse.totalVolume24h)}</dd>
          <dd className={styles["catStatNote"]}>Spot turnover across venues</dd>
        </div>
        <div className={styles["catStat"]}>
          <dt>{meta ? `24h ${meta.label.toLowerCase()} move` : "24h market move"}</dt>
          <dd className={styles["catStatVal"]}>
            {isStable ? "—" : <ChangeBadge value={move24h} variant="arrow" />}
          </dd>
          <dd className={styles["catStatNote"]}>
            {isStable ? (
              "Fiat-pegged settlement assets"
            ) : pulse.upCount + pulse.downCount > 0 ? (
              <>
                <span className={styles["statUp"]}>{pulse.upCount} up</span>
                {" / "}
                <span className={styles["statDown"]}>{pulse.downCount} down</span>
              </>
            ) : (
              "Market-cap weighted 24h change"
            )}
          </dd>
        </div>
        <div className={styles["catStat"]}>
          <dt>Listed tokens</dt>
          <dd className={styles["catStatVal"]}>{matchingTokens.length}</dd>
          <dd className={styles["catStatNote"]}>
            {meta ? meta.about : "Reviewed Solana spot & perp markets"}
          </dd>
        </div>
      </dl>

      {mag7Tokens.length >= 2 ? (
        <CategoryBundleCard
          anchor="bundle-mag7"
          title="Mag 7 bundle"
          about="Equal parts of Apple, Microsoft, Alphabet, Amazon, NVIDIA, Meta, and Tesla as Solana xStocks."
          tokens={mag7Tokens}
        />
      ) : null}

      {meta !== null && bundleTokens.length >= 2 ? (
        <CategoryBundleCard
          anchor="bundle"
          title={`${meta.label} bundle`}
          about={`Equal parts of the ${bundleTokens.length} largest ${meta.label} tokens by market cap, compared side by side or swapped via best-offer routing.`}
          tokens={bundleTokens}
        />
      ) : null}
    </div>
  );
}
