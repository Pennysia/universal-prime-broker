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
import type { LaunchpadToken, NewTokensFilter } from "../markets/types";
import styles from "./ExplorePage.module.css";
import { ExploreToolbar } from "./ExploreToolbar";
import { fetchLaunchpadTokens, launchpadToEnrichedToken } from "./explore-launchpad";
import {
  buildExploreUrl,
  defaultSortForFeed,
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

const REVIEWED_BY_MINT = new Map(REVIEWED_TOKENS.map((t) => [t.mint as string, t]));

/** Full dedicated `/explore` token browser with unified single sticky toolbar, Verified filter, and embedded launchpad screening. */
export function ExplorePageView({
  initialFeed = "all",
  initialCategory = "all",
  initialView = "grid",
  initialVerifiedOnly = false,
  initialMarket,
  initialNewTokens,
}: ExplorePageViewProps = {}) {
  const [feed, setFeed] = useState<ExploreFeedTab>(initialFeed);
  const [category, setCategory] = useState<ExploreCategoryFilter>(initialCategory);
  const [verifiedOnly, setVerifiedOnly] = useState(initialVerifiedOnly);
  const [query, setQuery] = useState("");
  const [sortOverride, setSortOverride] = useState<ExploreSort | null>(null);
  const [columnSort, setColumnSort] = useState<ListColumnSort | null>(null);
  const [view, setView] = useState<ExplorePageViewMode>(initialView);
  const [gateFilter, setGateFilter] = useState<NewTokensFilter>("all");
  const [newTokens, setNewTokens] = useState<readonly LaunchpadToken[] | null>(
    initialNewTokens ?? null,
  );
  const [newLoading, setNewLoading] = useState(false);
  const [newError, setNewError] = useState<string | null>(null);
  const [inspected, setInspected] = useState<LaunchpadToken | null>(null);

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
    setVerifiedOnly(parsed.verifiedOnly);
  }, []);

  const loadNewTokens = useCallback(async (signal?: AbortSignal) => {
    setNewLoading(true);
    setNewError(null);
    const result = await fetchLaunchpadTokens(signal);
    if ("tokens" in result) {
      setNewTokens(result.tokens);
    } else if (result.error !== "aborted") {
      setNewError(result.error);
    }
    setNewLoading(false);
  }, []);

  useEffect(() => {
    if (feed !== "new" || newTokens !== null) return;
    const controller = new AbortController();
    void loadNewTokens(controller.signal);
    return () => controller.abort();
  }, [feed, newTokens, loadNewTokens]);

  const syncUrl = useCallback(
    (nextFeed: ExploreFeedTab, nextCat: ExploreCategoryFilter, nextVerified: boolean) => {
      if (typeof window === "undefined") return;
      const nextUrl = buildExploreUrl(nextFeed, nextCat, nextVerified);
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.replaceState(null, "", nextUrl);
      }
    },
    [],
  );

  const selectFeed = (nextFeed: ExploreFeedTab) => {
    setFeed(nextFeed);
    setSortOverride(null);
    setColumnSort(null);
    syncUrl(nextFeed, category, verifiedOnly);
  };

  const selectCategory = (nextCat: ExploreCategoryFilter) => {
    setCategory(nextCat);
    syncUrl(feed, nextCat, verifiedOnly);
  };

  const toggleVerified = (next: boolean) => {
    setVerifiedOnly(next);
    syncUrl(feed, category, next);
  };

  const reviewedEnriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);
  const newEnriched = useMemo(() => {
    const raw = newTokens ?? [];
    const filtered = gateFilter === "passed" ? raw.filter((t) => t.gates.passed) : raw;
    return filtered.map((t) => launchpadToEnrichedToken(t, REVIEWED_BY_MINT));
  }, [newTokens, gateFilter]);

  const sourceTokens = feed === "new" ? newEnriched : reviewedEnriched;
  const visible = useMemo(() => {
    const base = filterAndOrderExploreTokens(sourceTokens, {
      feed,
      category,
      query,
      sortOverride,
      verifiedOnly,
    });
    return columnSort === null ? base : sortTokensByColumn(base, columnSort);
  }, [sourceTokens, feed, category, query, sortOverride, verifiedOnly, columnSort]);

  const activeSort = sortOverride ?? defaultSortForFeed(feed);
  const totalNew = newTokens?.length ?? 0;
  const passedNew = useMemo(
    () => (newTokens ?? []).filter((t) => t.gates.passed).length,
    [newTokens],
  );

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["titleRow"]}>
          <h1>Explore tokens</h1>
          <span className={styles["countPill"]}>
            {feed === "new" && newLoading && newTokens === null
              ? "Scanning…"
              : `${visible.length} ${visible.length === 1 ? "token" : "tokens"}`}
          </span>
        </div>
      </header>

      <ExploreToolbar
        feed={feed}
        category={category}
        query={query}
        activeSort={activeSort}
        view={view}
        verifiedOnly={verifiedOnly}
        onSelectFeed={selectFeed}
        onSelectCategory={selectCategory}
        onQuery={setQuery}
        onSort={(next) => {
          setSortOverride(next);
          setColumnSort(null);
        }}
        onView={setView}
        onVerifiedOnly={toggleVerified}
      />

      {feed === "new" ? (
        <div className={styles["newStrip"]}>
          <fieldset className={styles["newStripLeft"]} aria-label="Safety gate filter">
            <button
              type="button"
              className={cx(
                styles["gateFilterBtn"],
                gateFilter === "all" && styles["gateFilterBtnOn"],
              )}
              aria-pressed={gateFilter === "all"}
              onClick={() => setGateFilter("all")}
            >
              All pools ({totalNew})
            </button>
            <button
              type="button"
              className={cx(
                styles["gateFilterBtn"],
                gateFilter === "passed" && styles["gateFilterBtnOn"],
              )}
              aria-pressed={gateFilter === "passed"}
              onClick={() => setGateFilter("passed")}
            >
              Passed safety gates ({passedNew})
            </button>
          </fieldset>
          <div className={styles["newStripRight"]}>
            <span>Click Research on any pool to inspect fail-closed safety checks</span>
            <button
              type="button"
              className={styles["refreshBtn"]}
              disabled={newLoading}
              onClick={() => void loadNewTokens()}
            >
              {newLoading ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>
      ) : null}

      <div className={cx(styles["frame"], view === "grid" && styles["frameGrid"])}>
        {feed === "new" && newError !== null ? (
          <div className={styles["empty"]} role="alert">
            <span>{newError}</span>
            <button
              type="button"
              className={styles["emptyAction"]}
              onClick={() => void loadNewTokens()}
            >
              Retry scanner
            </button>
          </div>
        ) : feed === "new" && newLoading && newTokens === null ? (
          <div className={styles["empty"]}>Scanning newly listed Solana pools…</div>
        ) : visible.length === 0 ? (
          <div className={styles["empty"]}>
            <span>
              {verifiedOnly && feed === "new"
                ? "No newly listed launchpad pools are verified yet."
                : query.trim() !== ""
                  ? "No token matches your search. Try another symbol, name, or mint."
                  : "No tokens match the current filters."}
            </span>
            {verifiedOnly && feed === "new" ? (
              <button
                type="button"
                className={styles["emptyAction"]}
                onClick={() => toggleVerified(false)}
              >
                Show unverified newly listed tokens
              </button>
            ) : null}
          </div>
        ) : view === "grid" ? (
          <div className={styles["grid"]}>
            {visible.map((token) => (
              <TokenCard
                key={token.mint}
                token={token}
                edgeToEdge
                {...(feed === "new" ? { onInspectSafety: setInspected } : {})}
              />
            ))}
          </div>
        ) : (
          <TokenList
            tokens={visible}
            sort={columnSort}
            activeProviders={activeProviders}
            {...(feed === "new" ? { onInspectSafety: setInspected } : {})}
            onSort={(key) => setColumnSort((prev) => nextListSort(prev, key))}
            onResetSort={() => {
              setColumnSort(null);
              setSortOverride(null);
            }}
          />
        )}
      </div>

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
