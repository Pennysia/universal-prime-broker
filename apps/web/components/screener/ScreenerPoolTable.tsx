"use client";

import type { ScreenerEvaluation } from "@upb/core/screener-score";
import { useState } from "react";
import { fetchTokenIntelCached, type TokenIntelPayload } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import type { UniverseTokenWire } from "../markets/intelligence-types";
import { SortTriangles } from "../ui/SortTriangles";
import { evaluatePoolWithIntel } from "./decision-log";
import styles from "./Screener.module.css";
import { ScreenerPoolRow } from "./ScreenerPoolRow";
import type { ScreenedPoolWire } from "./screener-types";
import {
  nextSortState,
  type PoolSortDir,
  type PoolSortKey,
  type ScreenedPoolRow,
} from "./screener-view";

export interface ScreenerPoolTableProps {
  readonly rows: readonly ScreenedPoolRow[];
  readonly loading: boolean;
  readonly sortKey: PoolSortKey;
  readonly sortDir: PoolSortDir;
  readonly onChangeSort: (key: PoolSortKey, dir: PoolSortDir) => void;
  readonly fetchFn?: typeof fetch;
  readonly intelByMint?: Readonly<Record<string, TokenIntelPayload | null>>;
  readonly universeByMint?: ReadonlyMap<string, UniverseTokenWire>;
  readonly loggedRiskPools?: ReadonlySet<string>;
  readonly onRiskChecked?: (
    pool: ScreenedPoolWire,
    intel: TokenIntelPayload | null,
    evaluation: ScreenerEvaluation,
  ) => void;
}

const SORTABLE_NUM_COLS: readonly {
  readonly key: Exclude<PoolSortKey, "default">;
  readonly label: string;
  readonly hideClass?: "hideLg" | "hideMd" | "hideSm";
}[] = [
  { key: "price", label: "Price" },
  { key: "change5m", label: "5m %", hideClass: "hideSm" },
  { key: "change24h", label: "24h%" },
  { key: "flow1h", label: "1h Flow", hideClass: "hideMd" },
  { key: "vol24h", label: "Vol 24h" },
  { key: "liq", label: "Liq", hideClass: "hideSm" },
  { key: "fdvToLiq", label: "FDV / Liq", hideClass: "hideLg" },
  { key: "buyFlow", label: "Buy Flow" },
];

function ariaSortFor(
  activeKey: PoolSortKey,
  dir: PoolSortDir,
  colKey: Exclude<PoolSortKey, "default">,
): "ascending" | "descending" | "none" {
  if (activeKey !== colKey) return "none";
  return dir === "asc" ? "ascending" : "descending";
}

function SortHeaderButton({
  label,
  colKey,
  activeKey,
  dir,
  alignRight,
  onClick,
}: {
  readonly label: string;
  readonly colKey: Exclude<PoolSortKey, "default">;
  readonly activeKey: PoolSortKey;
  readonly dir: PoolSortDir;
  readonly alignRight?: boolean;
  readonly onClick: (key: Exclude<PoolSortKey, "default">) => void;
}) {
  const active = activeKey === colKey;
  return (
    <button
      type="button"
      className={cx(
        styles["sortBtn"],
        alignRight && styles["sortBtnNum"],
        active && styles["sortBtnActive"],
      )}
      onClick={() => onClick(colKey)}
    >
      <span>{label}</span>
      <SortTriangles dir={active ? dir : null} />
    </button>
  );
}

/** Hairline screened Solana DEX pools table matching Trending / All Markets token list design. */
export function ScreenerPoolTable({
  rows,
  loading,
  sortKey,
  sortDir,
  onChangeSort,
  fetchFn = fetch,
  intelByMint: controlledIntel,
  universeByMint,
  loggedRiskPools,
  onRiskChecked,
}: ScreenerPoolTableProps) {
  const [expandedPool, setExpandedPool] = useState<string | null>(null);
  const [localIntel, setLocalIntel] = useState<Readonly<Record<string, TokenIntelPayload | null>>>(
    {},
  );
  const [loadingMints, setLoadingMints] = useState<ReadonlySet<string>>(() => new Set());
  const intelByMint = controlledIntel ?? localIntel;

  const handleSortClick = (clickedKey: Exclude<PoolSortKey, "default">) => {
    const next = nextSortState(sortKey, sortDir, clickedKey);
    onChangeSort(next.sortKey, next.sortDir);
  };

  const toggleInspect = (pool: ScreenedPoolWire) => {
    if (expandedPool === pool.poolAddress) {
      setExpandedPool(null);
      return;
    }
    setExpandedPool(pool.poolAddress);
    const mint = pool.baseTokenMint;
    if (mint === null) return;
    const cached = intelByMint[mint];
    if (cached !== undefined && cached !== null && cached.reason === null) {
      if (!loggedRiskPools?.has(pool.poolAddress)) {
        onRiskChecked?.(pool, cached, evaluatePoolWithIntel(pool, cached));
      }
      return;
    }
    if (loadingMints.has(mint)) return;
    setLoadingMints((prev) => new Set(prev).add(mint));
    void fetchTokenIntelCached(mint, fetchFn, { deep: true }).then((payload) => {
      if (controlledIntel === undefined) {
        setLocalIntel((prev) => ({ ...prev, [mint]: payload }));
      }
      setLoadingMints((prev) => {
        if (!prev.has(mint)) return prev;
        const next = new Set(prev);
        next.delete(mint);
        return next;
      });
      onRiskChecked?.(pool, payload, evaluatePoolWithIntel(pool, payload));
    });
  };

  if (rows.length === 0) {
    return (
      <div className={styles["tableCard"]}>
        <p className={styles["emptyBox"]}>
          {loading
            ? "Screening live Solana DEX pools via CoinGecko Pro…"
            : "No Solana pools match these filters right now. Try broadening liquidity, FDV, or view toggles."}
        </p>
      </div>
    );
  }

  return (
    <div className={styles["tableCard"]}>
      <div className={styles["tableLegend"]}>
        <span>
          <strong className={styles["legendTitle"]}>Score (0–100)</strong> — liquidity, 24h volume,
          buy flow &amp; pool maturity
        </span>
        <span className={styles["legendScale"]}>
          <span className={styles["scoreGood"]}>70+</span> Strong
          <span className={styles["legendDot"]} aria-hidden="true">
            ·
          </span>
          <span className={styles["scoreWarn"]}>45–69</span> Watch
          <span className={styles["legendDot"]} aria-hidden="true">
            ·
          </span>
          <span className={styles["scoreBad"]}>&lt;45</span> High risk
        </span>
      </div>
      <div className={styles["tableScroll"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col" className={styles["colWatch"]}>
                <span className={styles["srOnly"]}>Watchlist</span>
              </th>
              <th scope="col" className={styles["colPool"]}>
                <button
                  type="button"
                  className={cx(
                    styles["sortBtn"],
                    sortKey === "default" && styles["sortBtnActive"],
                  )}
                  aria-label="Reset sort to default order"
                  title="Reset to default order"
                  onClick={() => onChangeSort("default", "desc")}
                >
                  <span>Pool</span>
                  <SortTriangles dir={sortKey === "default" ? "asc" : null} />
                </button>
              </th>
              <th
                scope="col"
                className={styles["num"]}
                aria-sort={ariaSortFor(sortKey, sortDir, "score")}
                title="Pennysia Score (0–100): liquidity, 24h volume, buy flow, and pool maturity"
              >
                <SortHeaderButton
                  label="Score"
                  colKey="score"
                  activeKey={sortKey}
                  dir={sortDir}
                  alignRight
                  onClick={handleSortClick}
                />
              </th>
              {SORTABLE_NUM_COLS.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={cx(styles["num"], col.hideClass && styles[col.hideClass])}
                  aria-sort={ariaSortFor(sortKey, sortDir, col.key)}
                >
                  <SortHeaderButton
                    label={col.label}
                    colKey={col.key}
                    activeKey={sortKey}
                    dir={sortDir}
                    alignRight
                    onClick={handleSortClick}
                  />
                </th>
              ))}
              <th scope="col" className={styles["hideMd"]}>
                Signals
              </th>
              <th scope="col" className={cx(styles["num"], styles["colActions"])}>
                <span className={styles["srOnly"]}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ pool, evaluation, extraPools }, idx) => {
              const intel =
                pool.baseTokenMint !== null ? (intelByMint[pool.baseTokenMint] ?? null) : null;
              const universeToken =
                pool.baseTokenMint !== null
                  ? (universeByMint?.get(pool.baseTokenMint) ?? null)
                  : null;
              const isLoadingIntel =
                pool.baseTokenMint !== null && loadingMints.has(pool.baseTokenMint);
              return (
                <ScreenerPoolRow
                  key={pool.poolAddress}
                  rank={idx + 1}
                  pool={pool}
                  evaluation={evaluation}
                  extraPools={extraPools}
                  isOpen={expandedPool === pool.poolAddress}
                  intel={intel}
                  universeToken={universeToken}
                  isLoadingIntel={isLoadingIntel}
                  fetchFn={fetchFn}
                  onToggleInspect={toggleInspect}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
