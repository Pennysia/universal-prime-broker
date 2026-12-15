"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import {
  type EnrichedToken,
  enrichTokens,
  TOKEN_CATEGORIES,
  type TokenMarketData,
} from "../../lib/market/catalog";
import { useExpandedCatalog } from "../../lib/market/universe-catalog";
import { usePerpsEnrichedTokens } from "../../lib/perps/token-perps";
import { cx } from "../../lib/ui/cx";
import { CategoryMenu } from "../home/MarketTools";
import { useLiveNewTokens } from "../home/TopDiscoverStrip";
import type { LaunchpadToken } from "../markets/types";
import { setHeaderSuppressed } from "../shell/useHeaderScroll";
import type { ExploreCategoryFilter } from "./explore-page-logic";
import { LaunchpadResearchDrawer } from "./LaunchpadResearchDrawer";
import { RankingBoardCard } from "./RankingBoardCard";
import { RankingDistributionCard } from "./RankingDistributionCard";
import styles from "./RankingPage.module.css";
import { RankingPulseCard } from "./RankingPulseCard";
import { buildMomentumScatter, buildOrderFlowSummary, buildVolumeShare } from "./ranking-analytics";
import {
  buildPriceDistribution,
  filterCatalogForRanking,
  RANKING_CARDS,
  selectRankingTokens,
} from "./ranking-logic";

const RANKING_CATEGORIES: readonly {
  readonly id: ExploreCategoryFilter;
  readonly label: string;
}[] = [{ id: "all", label: "All" }, ...TOKEN_CATEGORIES.map((c) => ({ id: c.id, label: c.label }))];

export interface RankingPageViewProps {
  readonly initialCategory?: ExploreCategoryFilter;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly initialNewTokens?: readonly LaunchpadToken[] | null;
  /** When true (inside `/explore?tab=rankings`), omits duplicate H1 header/footer and reuses Explore's catalog. */
  readonly embedded?: boolean;
  readonly catalogOverride?: readonly EnrichedToken[];
  readonly loadingNewOverride?: boolean;
}

/** Rankings board with category tabs, Top-10 ranking cards, price distribution, and pulse analytics. */
export function RankingPageView({
  initialCategory = "all",
  initialMarket,
  initialNewTokens,
  embedded = false,
  catalogOverride,
  loadingNewOverride,
}: RankingPageViewProps) {
  const [category, setCategory] = useState<ExploreCategoryFilter>(initialCategory);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [inspected, setInspected] = useState<LaunchpadToken | null>(null);
  const [stuck, setStuck] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const market = useResource("market", (api, signal) => api.market({ signal }));
  const liveNew = useLiveNewTokens(initialNewTokens);
  const liveNewTokens = initialNewTokens !== undefined ? initialNewTokens : liveNew.tokens;
  const loadingNew = loadingNewOverride ?? liveNew.loading;
  const marketRows = market.data?.tokens ?? initialMarket;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash.replace(/^#/, "");
    if (hash === "") return;
    const el = document.getElementById(hash);
    if (el !== null) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  useEffect(() => {
    let frame = 0;
    const syncStuck = () => {
      frame = 0;
      const el = sentinelRef.current;
      if (!el) return;
      const next = el.getBoundingClientRect().top <= 0;
      setStuck(next);
      setHeaderSuppressed(next);
    };
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(syncStuck);
    };
    syncStuck();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
      setHeaderSuppressed(false);
    };
  }, []);

  const reviewedEnriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);
  const loadedCatalog = usePerpsEnrichedTokens(useExpandedCatalog(reviewedEnriched));
  const catalog = catalogOverride ?? loadedCatalog;
  const byMint = useMemo(
    () => new Map<string, EnrichedToken>(catalog.map((t) => [t.mint, t])),
    [catalog],
  );
  const scopedTokens = useMemo(
    () => filterCatalogForRanking(catalog, category, verifiedOnly),
    [catalog, category, verifiedOnly],
  );
  const distribution = useMemo(() => buildPriceDistribution(scopedTokens), [scopedTokens]);
  const scatter = useMemo(
    () => buildMomentumScatter(scopedTokens, category),
    [scopedTokens, category],
  );
  const volumeShare = useMemo(
    () => buildVolumeShare(scopedTokens, category),
    [scopedTokens, category],
  );
  const orderFlow = useMemo(() => buildOrderFlowSummary(scopedTokens), [scopedTokens]);
  const activeCatLabel = RANKING_CATEGORIES.find((c) => c.id === category)?.label ?? "All";

  return (
    <article className={styles["page"]}>
      {!embedded ? (
        <header className={styles["sectionHead"]}>
          <div className={styles["titleRow"]}>
            <h1>Rankings</h1>
            <span className={styles["countPill"]}>
              {scopedTokens.length} {scopedTokens.length === 1 ? "token" : "tokens"}
            </span>
          </div>
          <p className={styles["subtitle"]}>
            Top 10 Solana tokens across Trending, Top Gainers, Top Losers, and Newly Listed —
            filtered by category.
          </p>
        </header>
      ) : null}

      <div ref={sentinelRef} className={styles["stickySentinel"]} aria-hidden="true" />
      <div
        className={cx(styles["stickyBar"], stuck && styles["stickyBarStuck"])}
        data-stuck={stuck ? "true" : undefined}
      >
        <div className={styles["barLeft"]}>
          <CategoryMenu options={RANKING_CATEGORIES} value={category} onChange={setCategory} />
          <fieldset className={styles["catCapsules"]} aria-label="Filter rankings by category">
            {RANKING_CATEGORIES.map((chip) => {
              const active = category === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  className={cx(styles["catCapsule"], active && styles["catCapsuleActive"])}
                  onClick={() => setCategory(chip.id)}
                >
                  {chip.label}
                </button>
              );
            })}
          </fieldset>
        </div>

        <label className={cx(styles["verifiedToggle"], verifiedOnly && styles["verifiedToggleOn"])}>
          <input
            type="checkbox"
            className={styles["verifiedInput"]}
            checked={verifiedOnly}
            onChange={(e) => setVerifiedOnly(e.target.checked)}
          />
          <span className={styles["verifiedBox"]} aria-hidden="true">
            {verifiedOnly ? (
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            ) : null}
          </span>
          <span>Verified only</span>
        </label>
      </div>

      <div className={styles["grid"]}>
        {RANKING_CARDS.map((spec) => (
          <RankingBoardCard
            key={spec.id}
            spec={spec}
            rows={selectRankingTokens(
              spec.id,
              catalog,
              liveNewTokens ?? [],
              byMint,
              category,
              verifiedOnly,
              10,
            )}
            loadingNew={loadingNew}
            onInspectSafety={setInspected}
          />
        ))}
      </div>

      <div className={styles["chartsGrid"]}>
        <RankingDistributionCard distribution={distribution} categoryLabel={activeCatLabel} />
        <RankingPulseCard
          categoryLabel={activeCatLabel}
          scatter={scatter}
          volumeShare={volumeShare}
          orderFlow={orderFlow}
          onSelectCategory={setCategory}
        />
      </div>

      <LaunchpadResearchDrawer token={inspected} onClose={() => setInspected(null)} />

      {!embedded ? (
        <p className={styles["footNote"]}>
          Data provided by{" "}
          <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
            CoinGecko
          </a>
          . <Link href="/explore">Explore tokens</Link> · <Link href="/markets">Markets</Link> ·{" "}
          <Link href="/perps">Perps</Link>
        </p>
      ) : null}
    </article>
  );
}
