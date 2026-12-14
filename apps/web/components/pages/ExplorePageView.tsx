"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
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
import type { TokenUniverseWire } from "../markets/intelligence-types";
import type { LaunchpadToken } from "../markets/types";
import { ScreenerTerminal } from "../screener/ScreenerTerminal";
import type { ScreenedPoolWire, ScreenerMode } from "../screener/screener-types";
import { ExploreFeedCards, type HighlightFeedId } from "./ExploreFeedCards";
import { ExploreFeedModal } from "./ExploreFeedModal";
import styles from "./ExplorePage.module.css";
import { ExploreToolbar } from "./ExploreToolbar";
import {
  buildExploreUrl,
  EXPLORE_WORKSPACE_HINTS,
  EXPLORE_WORKSPACE_TITLES,
  type ExploreCategoryFilter,
  type ExploreFeedTab,
  type ExploreWorkspaceTab,
  filterAndOrderExploreTokens,
  parseExploreUrl,
  parseExploreWorkspace,
} from "./explore-page-logic";
import { LaunchpadResearchDrawer } from "./LaunchpadResearchDrawer";

export type ExplorePageViewMode = "grid" | "list";

export interface ExplorePageViewProps {
  readonly initialWorkspace?: ExploreWorkspaceTab;
  readonly initialFeed?: ExploreFeedTab;
  readonly initialCategory?: ExploreCategoryFilter;
  readonly initialView?: ExplorePageViewMode;
  readonly initialVerifiedOnly?: boolean;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly initialNewTokens?: readonly LaunchpadToken[];
  readonly initialPools?: readonly ScreenedPoolWire[] | null;
  readonly initialUniverse?: TokenUniverseWire | null;
}

function toModalFeed(feed: ExploreFeedTab): HighlightFeedId | null {
  return feed === "trending" || feed === "gainers" || feed === "losers" || feed === "new"
    ? feed
    : null;
}

function toScreenerMode(workspace: ExploreWorkspaceTab): ScreenerMode {
  return workspace === "universe" ? "tokens" : workspace === "log" ? "log" : "pools";
}

/** Unified `/explore` workspace combining Tokens (catalog + top-3 highlights) with DEX Pool Screener, All 200+, and Decision Log. */
export function ExplorePageView({
  initialWorkspace = "tokens",
  initialFeed = "all",
  initialCategory = "all",
  initialView = "grid",
  initialVerifiedOnly = false,
  initialMarket,
  initialNewTokens,
  initialPools,
  initialUniverse,
}: ExplorePageViewProps = {}) {
  const [workspace, setWorkspace] = useState<ExploreWorkspaceTab>(initialWorkspace);
  const [screenerMounted, setScreenerMounted] = useState(initialWorkspace !== "tokens");
  const [logCount, setLogCount] = useState(initialPools?.length ?? 0);
  const [modalFeed, setModalFeed] = useState<HighlightFeedId | null>(() =>
    toModalFeed(initialFeed),
  );
  const [category, setCategory] = useState<ExploreCategoryFilter>(initialCategory);
  const [verifiedOnly, setVerifiedOnly] = useState(initialVerifiedOnly);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ExploreSort>("mcap");
  const [columnSort, setColumnSort] = useState<ListColumnSort | null>(null);
  const [view, setView] = useState<ExplorePageViewMode>(initialView);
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
    const qs = new URLSearchParams(window.location.search);
    const ws = parseExploreWorkspace(qs.get("view"));
    if (ws !== "tokens") {
      setWorkspace(ws);
      setScreenerMounted(true);
    }
    const parsed = parseExploreUrl(window.location.search);
    setModalFeed(toModalFeed(parsed.feed));
    setCategory(parsed.category);
    setVerifiedOnly(parsed.verifiedOnly);
  }, []);

  const syncUrl = useCallback(
    (nextWs: ExploreWorkspaceTab, nextCat: ExploreCategoryFilter, nextVerified: boolean) => {
      if (typeof window === "undefined") return;
      const nextUrl = buildExploreUrl("all", nextCat, nextVerified, nextWs);
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.replaceState(null, "", nextUrl);
      }
    },
    [],
  );

  const selectWorkspace = (next: ExploreWorkspaceTab) => {
    setWorkspace(next);
    if (next !== "tokens") setScreenerMounted(true);
    syncUrl(next, category, verifiedOnly);
  };

  const selectCategory = (nextCat: ExploreCategoryFilter) => {
    setCategory(nextCat);
    syncUrl(workspace, nextCat, verifiedOnly);
  };

  const toggleVerified = (next: boolean) => {
    setVerifiedOnly(next);
    syncUrl(workspace, category, next);
  };

  const reviewedEnriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);
  const visible = useMemo(() => {
    const base = filterAndOrderExploreTokens(reviewedEnriched, {
      feed: "all",
      category,
      query,
      sortOverride: sort,
      verifiedOnly,
    });
    return columnSort === null ? base : sortTokensByColumn(base, columnSort);
  }, [reviewedEnriched, category, query, sort, verifiedOnly, columnSort]);

  const tabs: readonly { readonly id: ExploreWorkspaceTab; readonly label: string }[] = [
    { id: "tokens", label: "Tokens" },
    { id: "pools", label: "DEX Pools" },
    { id: "universe", label: "All 200+" },
    { id: "log", label: logCount > 0 ? `Decision Log (${logCount})` : "Decision Log" },
  ];

  return (
    <article className={styles["page"]}>
      <div className={styles["workspaceBar"]}>
        <div className={styles["workspaceTabs"]} role="tablist" aria-label="Explore workspace">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={workspace === tab.id}
              className={cx(
                styles["workspaceTab"],
                workspace === tab.id && styles["workspaceTabActive"],
              )}
              onClick={() => selectWorkspace(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className={styles["workspaceHint"]}>{EXPLORE_WORKSPACE_HINTS[workspace]}</span>
      </div>

      {workspace === "tokens" ? (
        <>
          <ExploreFeedCards
            tokens={reviewedEnriched}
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
            onQuery={setQuery}
            onSort={(next) => {
              setSort(next);
              setColumnSort(null);
            }}
            onView={setView}
            onVerifiedOnly={toggleVerified}
          />

          <div className={cx(styles["frame"], view === "grid" && styles["frameGrid"])}>
            {visible.length === 0 ? (
              <div className={styles["empty"]}>
                <span>
                  {query.trim() !== ""
                    ? "No token matches your search. Try another symbol, name, or mint."
                    : "No tokens match the current category filter."}
                </span>
              </div>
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
                  setSort("mcap");
                }}
              />
            )}
          </div>
        </>
      ) : (
        <h1 className={styles["srOnly"]}>{EXPLORE_WORKSPACE_TITLES[workspace]}</h1>
      )}

      {screenerMounted ? (
        <div className={cx(workspace === "tokens" && styles["hiddenPanel"])}>
          <ScreenerTerminal
            embedded
            controlledMode={toScreenerMode(workspace)}
            onLogCountChange={setLogCount}
            {...(initialPools !== undefined ? { initialPools } : {})}
            {...(initialUniverse !== undefined ? { initialUniverse } : {})}
          />
        </div>
      ) : null}

      <ExploreFeedModal
        feed={modalFeed}
        tokens={reviewedEnriched}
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
        </a>{" "}
        &amp;{" "}
        <a
          href="https://www.geckoterminal.com/solana/pools"
          target="_blank"
          rel="noopener noreferrer"
        >
          GeckoTerminal
        </a>
        . <Link href="/markets">Markets</Link> · <Link href="/compare">Compare</Link> ·{" "}
        <Link href="/perps">Perps</Link>
      </p>
    </article>
  );
}
