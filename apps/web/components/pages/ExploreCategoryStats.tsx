"use client";

import { type ReactNode, useMemo, useState } from "react";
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

interface StatCellProps {
  readonly id: string;
  readonly label: string;
  readonly value: ReactNode;
  readonly info: ReactNode;
  readonly open: boolean;
  readonly onToggle: (id: string) => void;
  readonly onClose: () => void;
}

function StatCell({ id, label, value, info, open, onToggle, onClose }: StatCellProps) {
  const tipId = `cat-stat-tip-${id}`;
  return (
    <div className={styles["catStat"]}>
      <dt className={styles["catStatHead"]}>
        <span>{label}</span>
        <button
          type="button"
          className={styles["catStatInfoBtn"]}
          aria-label={`About ${label}`}
          aria-describedby={tipId}
          aria-expanded={open}
          onClick={() => onToggle(id)}
          onBlur={onClose}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </svg>
          <span id={tipId} role="tooltip" className={styles["catStatTip"]}>
            {info}
          </span>
        </button>
      </dt>
      <dd className={styles["catStatVal"]}>{value}</dd>
    </div>
  );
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
  const [openTip, setOpenTip] = useState<string | null>(null);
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

  const toggleTip = (id: string) => {
    setOpenTip((prev) => (prev === id ? null : id));
  };
  const closeTip = () => setOpenTip(null);

  const moveInfo: ReactNode = isStable ? (
    "Fiat-pegged settlement assets"
  ) : pulse.upCount + pulse.downCount > 0 ? (
    <>
      Market-cap weighted 24h change · <span className={styles["statUp"]}>{pulse.upCount} up</span>
      {" / "}
      <span className={styles["statDown"]}>{pulse.downCount} down</span>
    </>
  ) : (
    "Market-cap weighted 24h change"
  );

  return (
    <div className={styles["catOverview"]}>
      <dl className={styles["catStats"]} aria-label="Category figures">
        <StatCell
          id="mcap"
          label="Combined market cap"
          value={formatCompact(pulse.totalMarketCap)}
          info={isStable ? "Listed stablecoins (by supply)" : "Sum of priced tokens"}
          open={openTip === "mcap"}
          onToggle={toggleTip}
          onClose={closeTip}
        />
        <StatCell
          id="vol"
          label="24h volume"
          value={formatCompact(pulse.totalVolume24h)}
          info="Spot turnover across venues"
          open={openTip === "vol"}
          onToggle={toggleTip}
          onClose={closeTip}
        />
        <StatCell
          id="move"
          label={meta ? `24h ${meta.label.toLowerCase()} move` : "24h market move"}
          value={isStable ? "—" : <ChangeBadge value={move24h} variant="arrow" />}
          info={moveInfo}
          open={openTip === "move"}
          onToggle={toggleTip}
          onClose={closeTip}
        />
        <StatCell
          id="count"
          label="Listed tokens"
          value={matchingTokens.length}
          info={meta ? meta.about : "Reviewed Solana spot & perp markets"}
          open={openTip === "count"}
          onToggle={toggleTip}
          onClose={closeTip}
        />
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
