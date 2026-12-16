"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { useExpandedCatalog } from "../../lib/market/universe-catalog";
import { usePerpsEnrichedTokens } from "../../lib/perps/token-perps";
import { cx } from "../../lib/ui/cx";
import type { ExploreSort } from "../home/MarketTools";
import { TokenCard } from "../home/TokenCard";
import {
  type ListColumnSort,
  nextListSort,
  sortTokensByColumn,
  TokenList,
} from "../home/TokenList";
import { useLiveNewTokens } from "../home/TopDiscoverStrip";
import { LaunchpadResearchDrawer } from "../launchpad/LaunchpadResearchDrawer";
import { MarketsHub } from "../markets/MarketsHub";
import type { LaunchpadToken } from "../markets/types";
import { ProvidersDirectory } from "../providers/ProvidersDirectory";
import { ExploreBundlesTab } from "./ExploreBundlesTab";
import { ExploreCategoryStats } from "./ExploreCategoryStats";
import { ExploreFeedCards } from "./ExploreFeedCards";
import styles from "./ExplorePage.module.css";
import { ExploreSectionTabs } from "./ExploreSectionTabs";
import { ExploreToolbar } from "./ExploreToolbar";
import { ExploreTransactionsTab, type LiveSwapRow } from "./ExploreTransactionsTab";
import {
  buildExploreUrl,
  EXPLORE_SECTION_TABS,
  type ExploreCategoryFilter,
  type ExploreFeedTab,
  type ExploreSectionTab,
  filterAndOrderExploreTokens,
  parseExploreUrl,
} from "./explore-page-logic";
import { RankingPageView } from "./RankingPageView";

export type ExplorePageViewMode = "grid" | "list";

export interface ExplorePageViewProps {
  readonly initialSection?: ExploreSectionTab;
  readonly initialFeed?: ExploreFeedTab;
  readonly initialCategory?: ExploreCategoryFilter;
  readonly initialView?: ExplorePageViewMode;
  readonly initialVerifiedOnly?: boolean;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly initialNewTokens?: readonly LaunchpadToken[];
  readonly initialSwaps?: readonly LiveSwapRow[];
}

const GRID_PAGE_SIZE = 45;
const LIST_PAGE_SIZE = 50;

/** Dedicated `/explore` page: highlight cards plus tabbed Explore tokens | Bundles | Providers | Transactions views. */
export function ExplorePageView({
  initialSection = "tokens",
  initialCategory = "all",
  initialView = "grid",
  initialVerifiedOnly = false,
  initialMarket,
  initialNewTokens,
  initialSwaps,
}: ExplorePageViewProps = {}) {
  const [section, setSection] = useState<ExploreSectionTab>(initialSection);
  const [category, setCategory] = useState<ExploreCategoryFilter>(initialCategory);
  const [verifiedOnly, setVerifiedOnly] = useState(initialVerifiedOnly);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ExploreSort>("mcap");
  const [columnSort, setColumnSort] = useState<ListColumnSort | null>(null);
  const [view, setView] = useState<ExplorePageViewMode>(initialView);
  const [pages, setPages] = useState(1);
  const [inspected, setInspected] = useState<LaunchpadToken | null>(null);

  const market = useResource("market", (api, signal) => api.market({ signal }));
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const { tokens: liveNewTokens, loading: loadingNew } = useLiveNewTokens(initialNewTokens);
  const marketRows = market.data?.tokens ?? initialMarket;
  const activeProviders = useMemo(
    () => (meta.data ? meta.data.providers.filter((p) => p.enabled).map((p) => p.id) : null),
    [meta.data],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const applyFromLocation = () => {
      const p = parseExploreUrl(window.location.search, window.location.hash);
      setSection(p.section);
      setCategory(p.category);
      setVerifiedOnly(p.verifiedOnly);
    };
    const resetExplore = () => {
      setSection("tokens");
      setCategory("all");
      setVerifiedOnly(false);
      setPages(1);
      if (window.location.search || window.location.hash)
        window.history.replaceState(null, "", "/explore");
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    if (window.location.search.length > 1 || window.location.hash.length > 1) applyFromLocation();
    window.addEventListener("popstate", applyFromLocation);
    window.addEventListener("hashchange", applyFromLocation);
    window.addEventListener("upb:explore-reset", resetExplore);
    return () => {
      window.removeEventListener("popstate", applyFromLocation);
      window.removeEventListener("hashchange", applyFromLocation);
      window.removeEventListener("upb:explore-reset", resetExplore);
    };
  }, []);

  const syncUrl = useCallback(
    (nextSection: ExploreSectionTab, nextCat: ExploreCategoryFilter, nextVerified: boolean) => {
      if (typeof window === "undefined") return;
      const nextUrl = buildExploreUrl("all", nextCat, nextVerified, nextSection);
      const cur = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (cur !== nextUrl) window.history.replaceState(null, "", nextUrl);
    },
    [],
  );

  const selectSection = (nextSection: ExploreSectionTab) => {
    setSection(nextSection);
    setCategory("all");
    setPages(1);
    syncUrl(nextSection, "all", verifiedOnly);
  };

  const selectCategory = (nextCat: ExploreCategoryFilter) => {
    setCategory(nextCat);
    setPages(1);
    syncUrl(section, nextCat, verifiedOnly);
  };

  const handleBundleFilter = (nextFilter: string) => {
    const nextCat = parseExploreUrl(`?cat=${encodeURIComponent(nextFilter)}`).category;
    setCategory(nextCat);
    syncUrl("bundles", nextCat, verifiedOnly);
  };

  const toggleVerified = (next: boolean) => {
    setVerifiedOnly(next);
    setPages(1);
    syncUrl(section, category, next);
  };

  const reviewedEnriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);
  const catalog = usePerpsEnrichedTokens(useExpandedCatalog(reviewedEnriched));
  const visible = useMemo(() => {
    const base = filterAndOrderExploreTokens(catalog, {
      feed: "all",
      category,
      query,
      sortOverride: sort,
      verifiedOnly,
    });
    return columnSort === null ? base : sortTokensByColumn(base, columnSort);
  }, [catalog, category, query, sort, verifiedOnly, columnSort]);

  const pageSize = view === "list" ? LIST_PAGE_SIZE : GRID_PAGE_SIZE;
  const shown = visible.slice(0, pages * pageSize);
  const hasMore = shown.length < visible.length;
  const activeTabLabel =
    EXPLORE_SECTION_TABS.find((t) => t.id === section)?.label ?? "Explore tokens";

  return (
    <article className={styles["page"]}>
      <ExploreFeedCards
        tokens={catalog}
        newTokens={liveNewTokens ?? []}
        loadingNew={loadingNew}
        verifiedOnly={verifiedOnly}
        onOpenRanking={(feedId) => {
          selectSection("rankings");
          if (typeof window !== "undefined") {
            const url = `/explore?tab=rankings#${feedId}`;
            window.history.replaceState(null, "", url);
            window.requestAnimationFrame(() => {
              document
                .getElementById(feedId)
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            });
          }
        }}
      />

      <header className={styles["sectionHead"]}>
        <h1 className={styles["srOnly"]}>{activeTabLabel}</h1>
        <ExploreSectionTabs active={section} onSelect={selectSection} />
      </header>

      {section === "tokens" ? (
        <>
          <ExploreToolbar
            category={category}
            query={query}
            activeSort={sort}
            view={view}
            verifiedOnly={verifiedOnly}
            onSelectCategory={selectCategory}
            onQuery={(next) => {
              setQuery(next);
              setPages(1);
            }}
            onSort={(next) => {
              setSort(next);
              setColumnSort(null);
              setPages(1);
            }}
            onView={(next) => {
              setView(next);
              setPages(1);
            }}
            onVerifiedOnly={toggleVerified}
          />

          <ExploreCategoryStats category={category} allTokens={catalog} matchingTokens={visible} />

          <div className={cx(styles["frame"], view === "grid" && styles["frameGrid"])}>
            {shown.length === 0 ? (
              <div className={styles["empty"]}>
                <span>
                  {query.trim() !== ""
                    ? "No token matches your search. Try another symbol, name, or mint."
                    : "No tokens match the current category filter."}
                </span>
              </div>
            ) : view === "grid" ? (
              <div className={styles["grid"]}>
                {shown.map((token) => (
                  <TokenCard key={token.mint} token={token} edgeToEdge />
                ))}
              </div>
            ) : (
              <TokenList
                tokens={shown}
                totalCount={visible.length}
                sort={columnSort}
                activeProviders={activeProviders}
                onSort={(key) => setColumnSort((prev) => nextListSort(prev, key))}
              />
            )}
            {hasMore ? (
              <div className={styles["showMoreRow"]}>
                <button
                  type="button"
                  className={styles["showMore"]}
                  onClick={() => setPages((prev) => prev + 1)}
                >
                  Show more tokens ({visible.length - shown.length} remaining)
                </button>
              </div>
            ) : null}
          </div>
        </>
      ) : section === "rankings" ? (
        <RankingPageView
          embedded
          category={category}
          onSelectCategory={selectCategory}
          initialNewTokens={liveNewTokens}
          catalogOverride={catalog}
          loadingNewOverride={loadingNew}
          verifiedOnly={verifiedOnly}
          onVerifiedOnly={toggleVerified}
        />
      ) : section === "bundles" ? (
        <ExploreBundlesTab
          tokens={catalog}
          initialFilter={category === "all" ? "all" : category}
          onSelectFilter={handleBundleFilter}
          verifiedOnly={verifiedOnly}
          onVerifiedOnly={toggleVerified}
        />
      ) : section === "markets" ? (
        <MarketsHub embedded />
      ) : section === "providers" ? (
        <ProvidersDirectory embedded />
      ) : (
        <ExploreTransactionsTab
          tokens={catalog}
          {...(initialSwaps === undefined ? {} : { initialRows: initialSwaps })}
        />
      )}

      <LaunchpadResearchDrawer token={inspected} onClose={() => setInspected(null)} />

      <p className={styles["footNote"]}>
        Data provided by{" "}
        <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
          CoinGecko
        </a>
        . <Link href="/perps">Perps Analytics</Link>
      </p>
    </article>
  );
}
