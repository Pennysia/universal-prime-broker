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
import type { LaunchpadToken } from "../markets/types";
import { ExploreFeedCards, type HighlightFeedId } from "./ExploreFeedCards";
import { ExploreFeedModal } from "./ExploreFeedModal";
import styles from "./ExplorePage.module.css";
import { ExploreToolbar } from "./ExploreToolbar";
import {
  buildExploreUrl,
  type ExploreCategoryFilter,
  type ExploreFeedTab,
  filterAndOrderExploreTokens,
  parseExploreUrl,
} from "./explore-page-logic";
import { LaunchpadResearchDrawer } from "./LaunchpadResearchDrawer";

export type ExplorePageViewMode = "grid" | "list";

export interface ExplorePageViewProps {
  readonly initialFeed?: ExploreFeedTab;
  readonly initialCategory?: ExploreCategoryFilter;
  readonly initialView?: ExplorePageViewMode;
  readonly initialVerifiedOnly?: boolean;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly initialNewTokens?: readonly LaunchpadToken[];
}

function toModalFeed(feed: ExploreFeedTab): HighlightFeedId | null {
  if (feed === "trending" || feed === "gainers" || feed === "losers" || feed === "new") return feed;
  return null;
}

const GRID_PAGE_SIZE = 45;
const LIST_PAGE_SIZE = 50;

/** Dedicated `/explore` page: 4 Top-3 highlight cards (expandable to Top 10 modal), sticky capsule categories, and expanded Grid/List catalog. */
export function ExplorePageView({
  initialFeed = "all",
  initialCategory = "all",
  initialView = "grid",
  initialVerifiedOnly = false,
  initialMarket,
  initialNewTokens,
}: ExplorePageViewProps = {}) {
  const [modalFeed, setModalFeed] = useState<HighlightFeedId | null>(() =>
    toModalFeed(initialFeed),
  );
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
    if (typeof window === "undefined" || window.location.search.length <= 1) return;
    const parsed = parseExploreUrl(window.location.search);
    setModalFeed(toModalFeed(parsed.feed));
    setCategory(parsed.category);
    setVerifiedOnly(parsed.verifiedOnly);
  }, []);

  const syncUrl = useCallback((nextCat: ExploreCategoryFilter, nextVerified: boolean) => {
    if (typeof window === "undefined") return;
    const nextUrl = buildExploreUrl("all", nextCat, nextVerified);
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);

  const selectCategory = (nextCat: ExploreCategoryFilter) => {
    setCategory(nextCat);
    setPages(1);
    syncUrl(nextCat, verifiedOnly);
  };

  const toggleVerified = (next: boolean) => {
    setVerifiedOnly(next);
    setPages(1);
    syncUrl(category, next);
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

  return (
    <article className={styles["page"]}>
      <ExploreFeedCards
        tokens={catalog}
        newTokens={liveNewTokens ?? []}
        loadingNew={loadingNew}
        verifiedOnly={verifiedOnly}
        onOpenFeed={setModalFeed}
      />

      <header className={styles["sectionHead"]}>
        <div className={styles["titleRow"]}>
          <h1>Explore tokens</h1>
          <span className={styles["countPill"]}>
            {visible.length} {visible.length === 1 ? "token" : "tokens"}
          </span>
        </div>
      </header>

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
            sort={columnSort}
            activeProviders={activeProviders}
            onSort={(key) => setColumnSort((prev) => nextListSort(prev, key))}
            onResetSort={() => {
              setColumnSort(null);
              setSort("mcap");
            }}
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

      <ExploreFeedModal
        feed={modalFeed}
        tokens={catalog}
        newTokens={liveNewTokens ?? []}
        verifiedOnly={verifiedOnly}
        onClose={() => setModalFeed(null)}
        onInspectSafety={setInspected}
      />

      <LaunchpadResearchDrawer token={inspected} onClose={() => setInspected(null)} />

      <p className={styles["footNote"]}>
        Data provided by{" "}
        <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
          CoinGecko
        </a>
        . <Link href="/screener">Pool Screener</Link> · <Link href="/markets">Markets</Link> ·{" "}
        <Link href="/perps">Perps</Link>
      </p>
    </article>
  );
}
