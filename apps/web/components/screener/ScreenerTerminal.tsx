"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import type { TokenUniverseWire } from "../markets/intelligence-types";
import styles from "./Screener.module.css";
import { ScreenerCategoryPills } from "./ScreenerCategoryPills";
import { ScreenerCoinsTab } from "./ScreenerCoinsTab";
import { ScreenerDecisionLog } from "./ScreenerDecisionLog";
import { ScreenerFilters } from "./ScreenerFilters";
import { ScreenerStatsBar } from "./ScreenerPipelineBar";
import { ScreenerPoolTable } from "./ScreenerPoolTable";
import { ScreenerUniverseTab } from "./ScreenerUniverseTab";
import { ScreenerPager, ScreenerViewBar } from "./ScreenerViewBar";
import type { CoinsScreenerApiResponse, OnchainCategoryWire } from "./screener-coins-types";
import type { ScreenedPoolWire, ScreenerMode } from "./screener-types";
import { useScreenerState } from "./use-screener-state";

export interface ScreenerTerminalProps {
  readonly initialMode?: ScreenerMode;
  readonly initialPools?: readonly ScreenedPoolWire[] | null;
  readonly initialCoins?: CoinsScreenerApiResponse | null;
  readonly initialCategories?: readonly OnchainCategoryWire[] | null;
  readonly initialCategoriesTierRequired?: "analyst" | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly fetchFn?: typeof fetch;
}

/** `/screener` — Solana Trading Screener powered by CoinGecko Onchain & Coins Megafilters. */
export function ScreenerTerminal({
  initialMode = "pools",
  initialPools,
  initialCoins,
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

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["titleRow"]}>
          <h1 className={styles["srOnly"]}>Screener</h1>
          <div className={styles["modeTabs"]} role="tablist" aria-label="Screener mode">
            {(
              [
                ["pools", "Pools"],
                ["coins", "Coins"],
                ["tokens", "Tokens (200+)"],
                ["log", `Decision Log (${s.decisionLog.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={s.mode === id}
                className={cx(styles["modeBtn"], s.mode === id && styles["modeBtnActive"])}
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
          />

          <ScreenerCategoryPills
            activeCategoryId={s.activeCategoryId}
            loading={s.poolsLoading}
            onSelectCategory={s.selectCategory}
            {...(initialCategories !== undefined ? { initialCategories } : {})}
            initialTierRequired={initialCategoriesTierRequired}
            fetchFn={fetchFn}
          />

          <ScreenerViewBar
            view={s.viewOpts}
            shownCount={s.visibleRows.length}
            totalCount={s.pools.length}
            observedAt={s.lastUpdatedAt}
            loading={s.poolsLoading}
            onChangeView={s.setViewOpts}
            onRefresh={s.refreshPools}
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
      ) : s.mode === "coins" ? (
        <ScreenerCoinsTab
          {...(initialCoins !== undefined ? { initialData: initialCoins } : {})}
          fetchFn={fetchFn}
        />
      ) : s.mode === "log" ? (
        <ScreenerDecisionLog entries={s.decisionLog} onClear={s.handleClearLog} />
      ) : (
        <ScreenerUniverseTab universe={s.universe} loading={s.uniLoading} />
      )}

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
        <Link href="/markets">Markets</Link> · <Link href="/new-tokens">New launches</Link> ·{" "}
        <Link href="/perps">Perps</Link>
      </p>
    </article>
  );
}
