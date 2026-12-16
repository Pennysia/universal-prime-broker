"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import { type DeepPoolRow, DeepPoolsPanel } from "../markets/DeepPoolsPanel";
import type { TokenUniverseWire, TrendingPoolWire } from "../markets/intelligence-types";
import { TrendingPoolsCard } from "../markets/MarketsTrendingPools";
import styles from "./Screener.module.css";
import { ScreenerCategoryPills } from "./ScreenerCategoryPills";
import { ScreenerDecisionLog } from "./ScreenerDecisionLog";
import { ScreenerFilters } from "./ScreenerFilters";
import { ScreenerStatsBar } from "./ScreenerPipelineBar";
import { ScreenerPoolTable } from "./ScreenerPoolTable";
import { ScreenerPager, ScreenerViewBar } from "./ScreenerViewBar";
import type { OnchainCategoryWire } from "./screener-coins-types";
import type { ScreenedPoolWire, ScreenerMode } from "./screener-types";
import { useScreenerState } from "./use-screener-state";

export interface ScreenerTerminalProps {
  /** When true (embedded inside `/explore?tab=markets&section=pools`), omits page-level chrome. */
  readonly embedded?: boolean;
  readonly initialMode?: ScreenerMode;
  readonly initialPools?: readonly ScreenedPoolWire[] | null;
  readonly trendingPools?: readonly TrendingPoolWire[];
  readonly initialDeepPools?: readonly DeepPoolRow[] | null;
  readonly initialCategories?: readonly OnchainCategoryWire[] | null;
  readonly initialCategoriesTierRequired?: "analyst" | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly fetchFn?: typeof fetch;
}

/** Unified Solana DEX Pools & Screener desk (Pool Screener, Top & Trending, Decision Log). */
export function ScreenerTerminal({
  embedded = false,
  initialMode = "pools",
  initialPools,
  trendingPools = [],
  initialDeepPools,
  initialCategories,
  initialCategoriesTierRequired = null,
  initialUniverse,
  fetchFn = fetch,
}: ScreenerTerminalProps) {
  const s = useScreenerState({
    initialMode,
    ...(initialPools !== undefined ? { initialPools } : {}),
    ...(initialUniverse !== undefined ? { initialUniverse } : {}),
    fetchFn,
  });

  const body = (
    <>
      <header className={styles["header"]}>
        <div className={styles["titleRow"]}>
          {embedded ? null : <h1 className={styles["srOnly"]}>DEX Pools &amp; Screener</h1>}
          <div className={styles["modeTabs"]} role="tablist" aria-label="DEX Pools view">
            {(
              [
                ["pools", "Pool Screener", s.mode === "pools"],
                ["top", "Top & Trending", s.mode === "top"],
                ["log", `Decision Log (${s.decisionLog.length})`, s.mode === "log"],
              ] as const
            ).map(([id, label, active]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                className={cx(styles["modeBtn"], active && styles["modeBtnActive"])}
                onClick={() => s.selectMode(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {s.mode === "pools" ? (
          <ScreenerStatsBar
            summary={s.summary}
            verdictCounts={s.verdictCounts}
            loading={s.poolsLoading}
          />
        ) : null}
      </header>

      {s.mode === "pools" ? (
        <>
          <ScreenerFilters
            filters={s.filters}
            loading={s.poolsLoading}
            onSelectPreset={s.selectPreset}
            onChange={(next) => s.setFilters({ ...next, page: 1 })}
            onApply={() => s.applyAndFetch({ ...s.filters, page: 1 })}
            themesSlot={
              <ScreenerCategoryPills
                activeCategoryId={s.activeCategoryId}
                loading={s.poolsLoading}
                onSelectCategory={s.selectCategory}
                {...(initialCategories !== undefined ? { initialCategories } : {})}
                initialTierRequired={initialCategoriesTierRequired}
                fetchFn={fetchFn}
              />
            }
            viewSlot={
              <ScreenerViewBar
                view={s.viewOpts}
                shownCount={s.visibleRows.length}
                totalCount={s.pools.length}
                observedAt={s.lastUpdatedAt}
                loading={s.poolsLoading}
                onChangeView={s.setViewOpts}
                onRefresh={s.refreshPools}
              />
            }
          />

          {s.poolsFallback === "network_pools" ? (
            <p className={styles["tierNotice"]} role="status">
              Showing Solana network pools (Demo fallback). Upgrade to CoinGecko Analyst tier for
              parameterized megafilter presets.
            </p>
          ) : null}

          {s.poolsReason !== null ? (
            <p className={styles["warnBanner"]} role="alert">
              Pool screener unavailable ({s.poolsReason}).
            </p>
          ) : null}

          <ScreenerPoolTable
            rows={s.visibleRows}
            loading={s.poolsLoading}
            sortKey={s.viewOpts.sortKey}
            sortDir={s.viewOpts.sortDir}
            onChangeSort={(sortKey, sortDir) => s.setViewOpts((v) => ({ ...v, sortKey, sortDir }))}
            fetchFn={fetchFn}
            intelByMint={s.intelByMint}
            universeByMint={s.universeByMint}
            loggedRiskPools={s.loggedRiskPools}
            onRiskChecked={s.handleRiskChecked}
          />

          {s.activeCategoryId === null ? (
            <ScreenerPager
              page={s.filters.page}
              rawCount={s.pools.length}
              loading={s.poolsLoading}
              onPageChange={(nextPage) => s.applyAndFetch({ ...s.filters, page: nextPage })}
            />
          ) : null}
        </>
      ) : s.mode === "top" ? (
        <div className={styles["topStack"]}>
          <TrendingPoolsCard pools={trendingPools} />
          <DeepPoolsPanel
            fetchFn={fetchFn}
            {...(initialDeepPools !== undefined ? { initialPools: initialDeepPools } : {})}
          />
        </div>
      ) : (
        <ScreenerDecisionLog entries={s.decisionLog} onClear={s.handleClearLog} />
      )}

      {embedded ? null : (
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
          . Scores &amp; verdicts computed by Pennysia (not CoinGecko fields).{" "}
          <Link href="/new-tokens">New launches</Link> · <Link href="/perps">Perps Analytics</Link>
        </p>
      )}
    </>
  );

  if (embedded) {
    return (
      <section id="pools" className={styles["page"]} aria-label="Solana DEX pools and screener">
        {body}
      </section>
    );
  }

  return <article className={styles["page"]}>{body}</article>;
}
