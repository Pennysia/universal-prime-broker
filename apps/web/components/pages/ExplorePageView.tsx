"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import exploreStyles from "../home/Explore.module.css";
import { CategoryMenu, type ExploreSort, MarketSearch, SortMenu } from "../home/MarketTools";
import { TokenCard } from "../home/TokenCard";
import {
  type ListColumnSort,
  nextListSort,
  sortTokensByColumn,
  TokenList,
} from "../home/TokenList";
import { NewTokensScreen } from "../markets/NewTokensScreen";
import styles from "./ExplorePage.module.css";
import {
  buildExploreUrl,
  defaultSortForFeed,
  EXPLORE_CATEGORY_CHIPS,
  EXPLORE_FEED_TABS,
  type ExploreCategoryFilter,
  type ExploreFeedTab,
  filterAndOrderExploreTokens,
  parseExploreUrl,
} from "./explore-page-logic";

export type ExplorePageViewMode = "grid" | "list";

export interface ExplorePageViewProps {
  readonly initialFeed?: ExploreFeedTab;
  readonly initialCategory?: ExploreCategoryFilter;
  readonly initialView?: ExplorePageViewMode;
  readonly initialMarket?: readonly TokenMarketData[];
}

/** Full dedicated `/explore` token browser with main discovery tabs, categories, and Grid/List switcher. */
export function ExplorePageView({
  initialFeed = "all",
  initialCategory = "all",
  initialView = "grid",
  initialMarket,
}: ExplorePageViewProps = {}) {
  const [feed, setFeed] = useState<ExploreFeedTab>(initialFeed);
  const [category, setCategory] = useState<ExploreCategoryFilter>(initialCategory);
  const [query, setQuery] = useState("");
  const [sortOverride, setSortOverride] = useState<ExploreSort | null>(null);
  const [columnSort, setColumnSort] = useState<ListColumnSort | null>(null);
  const [view, setView] = useState<ExplorePageViewMode>(initialView);

  const market = useResource("market", (api, signal) => api.market({ signal }));
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const marketRows = market.data?.tokens ?? initialMarket;
  const activeProviders = useMemo(
    () => (meta.data ? meta.data.providers.filter((p) => p.enabled).map((p) => p.id) : null),
    [meta.data],
  );

  useEffect(() => {
    if (typeof window === "undefined" || window.location.search.length <= 1) return;
    const parsed = parseExploreUrl(window.location.search);
    setFeed(parsed.feed);
    setCategory(parsed.category);
  }, []);

  const syncUrl = useCallback((nextFeed: ExploreFeedTab, nextCat: ExploreCategoryFilter) => {
    if (typeof window === "undefined") return;
    const nextUrl = buildExploreUrl(nextFeed, nextCat);
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);

  const selectFeed = (nextFeed: ExploreFeedTab) => {
    setFeed(nextFeed);
    setSortOverride(null);
    setColumnSort(null);
    syncUrl(nextFeed, category);
  };

  const selectCategory = (nextCat: ExploreCategoryFilter) => {
    setCategory(nextCat);
    syncUrl(feed, nextCat);
  };

  const allTokens = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);
  const visible = useMemo(() => {
    const base = filterAndOrderExploreTokens(allTokens, {
      feed,
      category,
      query,
      sortOverride,
    });
    return columnSort === null ? base : sortTokensByColumn(base, columnSort);
  }, [allTokens, feed, category, query, sortOverride, columnSort]);

  const activeSort = sortOverride ?? defaultSortForFeed(feed);

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["titleRow"]}>
          <h1>Explore tokens</h1>
          {feed !== "new" ? (
            <span className={styles["countPill"]}>
              {visible.length} {visible.length === 1 ? "token" : "tokens"}
            </span>
          ) : null}
        </div>
      </header>

      <div className={styles["feedTabs"]} role="tablist" aria-label="Token discovery feeds">
        {EXPLORE_FEED_TABS.map((tab) => {
          const active = feed === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={cx(styles["feedTab"], active && styles["feedTabActive"])}
              onClick={() => selectFeed(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {feed === "new" ? (
        <NewTokensScreen />
      ) : (
        <>
          <div className={styles["controlsBar"]}>
            <CategoryMenu
              options={EXPLORE_CATEGORY_CHIPS}
              value={category}
              onChange={selectCategory}
            />

            <fieldset className={styles["catChips"]} aria-label="Filter tokens by category">
              {EXPLORE_CATEGORY_CHIPS.map((chip) => {
                const active = category === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    className={cx(styles["catChip"], active && styles["catChipActive"])}
                    onClick={() => selectCategory(chip.id)}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </fieldset>

            <div className={styles["tools"]}>
              <MarketSearch query={query} onQuery={setQuery} />
              <SortMenu
                sort={activeSort}
                onSort={(next) => {
                  setSortOverride(next);
                  setColumnSort(null);
                }}
              />
              <fieldset className={exploreStyles["toggle"]} aria-label="Token layout">
                <button
                  type="button"
                  className={cx(
                    exploreStyles["toggleBtn"],
                    view === "grid" && exploreStyles["toggleActive"],
                  )}
                  aria-label="Grid view"
                  aria-pressed={view === "grid"}
                  onClick={() => setView("grid")}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="4" y="4" width="7" height="7" rx="1.5" />
                    <rect x="13" y="4" width="7" height="7" rx="1.5" />
                    <rect x="4" y="13" width="7" height="7" rx="1.5" />
                    <rect x="13" y="13" width="7" height="7" rx="1.5" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={cx(
                    exploreStyles["toggleBtn"],
                    view === "list" && exploreStyles["toggleActive"],
                  )}
                  aria-label="List view"
                  aria-pressed={view === "list"}
                  onClick={() => setView("list")}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </button>
              </fieldset>
            </div>
          </div>

          <div className={cx(styles["frame"], view === "grid" && styles["frameGrid"])}>
            {visible.length === 0 ? (
              <p className={styles["empty"]}>
                {query.trim() !== ""
                  ? "No token matches your search. Try another symbol, name, or mint."
                  : "No tokens match this feed and category."}
              </p>
            ) : view === "grid" ? (
              <div className={styles["grid"]}>
                {visible.map((token) => (
                  <TokenCard key={token.mint} token={token} edgeToEdge />
                ))}
              </div>
            ) : (
              <TokenList
                tokens={visible}
                sort={columnSort}
                activeProviders={activeProviders}
                onSort={(key) => setColumnSort((prev) => nextListSort(prev, key))}
                onResetSort={() => {
                  setColumnSort(null);
                  setSortOverride(null);
                }}
              />
            )}
          </div>
        </>
      )}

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
