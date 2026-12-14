"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import type { TokenUniverseWire } from "../markets/intelligence-types";
import styles from "./Screener.module.css";
import { ScreenerAlertsPanel } from "./ScreenerAlertsPanel";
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
  readonly initialPools?: readonly ScreenedPoolWire[] | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly fetchFn?: typeof fetch;
}

/** `/screener` — Solana Trading Screener powered by CoinGecko Onchain Megafilter. */
export function ScreenerTerminal({
  initialMode = "pools",
  initialPools,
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
          <h1>Screener</h1>
          {s.mode === "pools" ? (
            <ScreenerStatsBar
              summary={s.summary}
              verdictCounts={s.verdictCounts}
              loading={s.poolsLoading}
              alertCount={s.alerts.rules.length}
              onSelectMode={s.selectMode}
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

          {s.alertDraft !== null ? (
            <ScreenerAlertsPanel
              rules={s.alerts.rules}
              draft={s.alertDraft}
              draftError={s.alertError}
              observedByMint={s.observedByMint}
              onChangeDraft={s.setAlertDraft}
              onSubmitDraft={s.submitPoolAlert}
              onCancelDraft={s.cancelPoolAlert}
              onRemoveRule={s.alerts.remove}
            />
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
            onOpenAlert={s.openPoolAlert}
          />

          <ScreenerPager
            page={s.filters.page}
            rawCount={s.pools.length}
            loading={s.poolsLoading}
            onPageChange={(nextPage) => s.applyAndFetch({ ...s.filters, page: nextPage })}
          />
        </>
      ) : s.mode === "log" ? (
        <ScreenerDecisionLog
          entries={s.decisionLog}
          observedByMint={s.observedByMint}
          onClear={s.handleClearLog}
        />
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
