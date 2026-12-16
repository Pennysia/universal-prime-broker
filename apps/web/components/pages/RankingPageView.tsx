"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import {
  type EnrichedToken,
  enrichTokens,
  TOKEN_CATEGORIES,
  type TokenMarketData,
} from "../../lib/market/catalog";
import { useExpandedCatalog } from "../../lib/market/universe-catalog";
import { usePerpsEnrichedTokens } from "../../lib/perps/token-perps";
import { useLiveNewTokens } from "../home/TopDiscoverStrip";
import { LaunchpadResearchDrawer } from "../launchpad/LaunchpadResearchDrawer";
import type { LaunchpadToken } from "../markets/types";
import { ExploreToolbar } from "./ExploreToolbar";
import type { ExploreCategoryFilter } from "./explore-page-logic";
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
  readonly category?: ExploreCategoryFilter;
  readonly onSelectCategory?: (next: ExploreCategoryFilter) => void;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly initialNewTokens?: readonly LaunchpadToken[] | null;
  /** When true (inside `/explore?tab=rankings`), mounts directly into Explore's flex flow using ExploreToolbar. */
  readonly embedded?: boolean;
  readonly catalogOverride?: readonly EnrichedToken[];
  readonly loadingNewOverride?: boolean;
  readonly verifiedOnly?: boolean;
  readonly onVerifiedOnly?: (next: boolean) => void;
}

/** Rankings board with ExploreToolbar category capsules, Top-10 cards, price distribution, and pulse analytics. */
export function RankingPageView({
  initialCategory = "all",
  category: controlledCategory,
  onSelectCategory: onControlledCategory,
  initialMarket,
  initialNewTokens,
  embedded = false,
  catalogOverride,
  loadingNewOverride,
  verifiedOnly: controlledVerified,
  onVerifiedOnly: onControlledVerified,
}: RankingPageViewProps) {
  const [localCategory, setLocalCategory] = useState<ExploreCategoryFilter>(initialCategory);
  const [localVerified, setLocalVerified] = useState(false);
  const [query, setQuery] = useState("");
  const [inspected, setInspected] = useState<LaunchpadToken | null>(null);

  const category = controlledCategory ?? localCategory;
  const setCategory = onControlledCategory ?? setLocalCategory;
  const verifiedOnly = controlledVerified ?? localVerified;
  const setVerifiedOnly = onControlledVerified ?? setLocalVerified;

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

  const reviewedEnriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);
  const loadedCatalog = usePerpsEnrichedTokens(useExpandedCatalog(reviewedEnriched));
  const rawCatalog = catalogOverride ?? loadedCatalog;

  const q = query.trim().toLowerCase();
  const catalog = useMemo(
    () =>
      q === ""
        ? rawCatalog
        : rawCatalog.filter(
            (t) =>
              t.symbol.toLowerCase().includes(q) ||
              t.name.toLowerCase().includes(q) ||
              t.mint.toLowerCase().includes(q),
          ),
    [rawCatalog, q],
  );
  const filteredNewTokens = useMemo(
    () =>
      q === ""
        ? (liveNewTokens ?? [])
        : (liveNewTokens ?? []).filter(
            (t) =>
              t.symbol.toLowerCase().includes(q) ||
              t.name.toLowerCase().includes(q) ||
              t.mint.toLowerCase().includes(q),
          ),
    [liveNewTokens, q],
  );

  const byMint = useMemo(
    () => new Map<string, EnrichedToken>(rawCatalog.map((t) => [t.mint, t])),
    [rawCatalog],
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

  const content = (
    <>
      <ExploreToolbar
        category={category}
        categories={RANKING_CATEGORIES}
        categoriesLabel="Filter rankings by category"
        query={query}
        verifiedOnly={verifiedOnly}
        onSelectCategory={setCategory}
        onQuery={setQuery}
        onVerifiedOnly={setVerifiedOnly}
      />

      <div className={styles["grid"]}>
        {RANKING_CARDS.map((spec) => (
          <RankingBoardCard
            key={spec.id}
            spec={spec}
            rows={selectRankingTokens(
              spec.id,
              catalog,
              filteredNewTokens,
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
    </>
  );

  if (embedded) return content;

  return (
    <article className={styles["page"]}>
      <header className={styles["sectionHead"]}>
        <div className={styles["titleRow"]}>
          <h1>Rankings</h1>
          <span className={styles["countPill"]}>
            {scopedTokens.length} {scopedTokens.length === 1 ? "token" : "tokens"}
          </span>
        </div>
        <p className={styles["subtitle"]}>
          Top 10 Solana tokens across Trending, Top Gainers, Top Losers, and Newly Listed — filtered
          by category.
        </p>
      </header>
      {content}
      <p className={styles["footNote"]}>
        Data provided by{" "}
        <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
          CoinGecko
        </a>
        . <Link href="/explore">Explore tokens</Link> ·{" "}
        <Link href="/explore?tab=markets">Market Data</Link> ·{" "}
        <Link href="/perps">Perps Analytics</Link>
      </p>
    </article>
  );
}
