"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import type { TokenUniverseWire } from "../markets/intelligence-types";
import styles from "./Screener.module.css";
import { ScreenerDecisionLog } from "./ScreenerDecisionLog";
import { ScreenerFilters } from "./ScreenerFilters";
import { ScreenerStatsBar } from "./ScreenerPipelineBar";
import { ScreenerPoolTable } from "./ScreenerPoolTable";
import { ScreenerUniverseTab } from "./ScreenerUniverseTab";
import { ScreenerPager, ScreenerViewBar } from "./ScreenerViewBar";
import type { ScreenedPoolWire, ScreenerMode } from "./screener-types";
import { useScreenerState } from "./use-screener-state";

export interface ScreenerTerminalProps {
  readonly initialMode?: ScreenerMode;
  readonly controlledMode?: ScreenerMode;
  readonly embedded?: boolean;
  readonly onLogCountChange?: (count: number) => void;
  readonly initialPools?: readonly ScreenedPoolWire[] | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly fetchFn?: typeof fetch;
}

/** Solana Trading Screener powered by CoinGecko Onchain Megafilter (standalone or embedded in `/explore`). */
export function ScreenerTerminal({
  initialMode = "pools",
  controlledMode,
  embedded = false,
  onLogCountChange,
  initialPools,
  initialUniverse,
  fetchFn = fetch,
}: ScreenerTerminalProps) {
  const s = useScreenerState({
    initialMode,
    ...(controlledMode !== undefined ? { controlledMode } : {}),
    ...(embedded ? { basePath: "/explore" as const } : {}),
    ...(onLogCountChange !== undefined ? { onLogCountChange } : {}),
    ...(initialPools !== undefined ? { initialPools } : {}),
    ...(initialUniverse !== undefined ? { initialUniverse } : {}),
    fetchFn,
  });

  const body = (
    <>
      {embedded ? (
        <div className={styles["embeddedHeader"]}>
          <div className={styles["modeTabs"]} role="tablist" aria-label="Screener mode">
            {(
              [
                ["pools", "Pools"],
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
          {s.mode === "pools" ? (
            <ScreenerStatsBar
              summary={s.summary}
              verdictCounts={s.verdictCounts}
              loading={s.poolsLoading}
            />
          ) : null}
        </div>
      ) : (
        <header className={styles["header"]}>
          <div className={styles["titleRow"]}>
            <h1>Screener</h1>
            {s.mode === "pools" ? (
              <ScreenerStatsBar
                summary={s.summary}
                verdictCounts={s.verdictCounts}
                loading={s.poolsLoading}
              />
            ) : null}
          </div>

          <div className={styles["modeTabs"]} role="tablist" aria-label="Screener mode">
            {(
              [
                ["pools", "Pools"],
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
        </header>
      )}

      {s.mode === "pools" ? (
        <>
          <ScreenerFilters
            filters={s.filters}
            loading={s.poolsLoading}
            onSelectPreset={(preset) => s.applyAndFetch(preset.defaults)}
            onChange={(next) => s.setFilters({ ...next, page: 1 })}
            onApply={() => s.applyAndFetch({ ...s.filters, page: 1 })}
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

          <ScreenerPager
            page={s.filters.page}
            rawCount={s.pools.length}
            loading={s.poolsLoading}
            onPageChange={(nextPage) => s.applyAndFetch({ ...s.filters, page: nextPage })}
          />
        </>
      ) : s.mode === "log" ? (
        <ScreenerDecisionLog entries={s.decisionLog} onClear={s.handleClearLog} />
      ) : (
        <ScreenerUniverseTab universe={s.universe} loading={s.uniLoading} />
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
          <Link href="/markets">Markets</Link> · <Link href="/new-tokens">New launches</Link> ·{" "}
          <Link href="/perps">Perps</Link>
        </p>
      )}
    </>
  );

  return embedded ? (
    <div className={styles["page"]}>{body}</div>
  ) : (
    <article className={styles["page"]}>{body}</article>
  );
}
