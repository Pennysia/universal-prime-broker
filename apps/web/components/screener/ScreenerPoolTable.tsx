"use client";

import type { ScreenerEvaluation } from "@upb/core/screener-score";
import { useState } from "react";
import { fetchTokenIntelCached, type TokenIntelPayload } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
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
  readonly loggedRiskPools?: ReadonlySet<string>;
  readonly onRiskChecked?: (
    pool: ScreenedPoolWire,
    intel: TokenIntelPayload | null,
    evaluation: ScreenerEvaluation,
  ) => void;
  readonly onOpenAlert?: (pool: ScreenedPoolWire) => void;
}

const SORTABLE_NUM_COLS: readonly {
  readonly key: Exclude<PoolSortKey, "default">;
  readonly label: string;
}[] = [
  { key: "price", label: "Price" },
  { key: "change1h", label: "1h" },
  { key: "change24h", label: "24h" },
  { key: "vol24h", label: "24h Vol" },
  { key: "liq", label: "Liquidity" },
  { key: "turnover", label: "Vol/Liq" },
  { key: "age", label: "Age" },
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
      {active ? <span aria-hidden="true">{dir === "asc" ? "↑" : "↓"}</span> : null}
    </button>
  );
}

/** Screened Solana DEX pools table with clickable column sorting & lazy Analyst Pro Risk drawer. */
export function ScreenerPoolTable({
  rows,
  loading,
  sortKey,
  sortDir,
  onChangeSort,
  fetchFn = fetch,
  intelByMint: controlledIntel,
  loggedRiskPools,
  onRiskChecked,
  onOpenAlert,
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
      <div className={styles["tableScroll"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col">Pool</th>
              <th
                scope="col"
                aria-sort={ariaSortFor(sortKey, sortDir, "score")}
                title="Computed by Pennysia — not a CoinGecko field"
              >
                <SortHeaderButton
                  label="Score"
                  colKey="score"
                  activeKey={sortKey}
                  dir={sortDir}
                  onClick={handleSortClick}
                />
              </th>
              <th scope="col">DEX</th>
              {SORTABLE_NUM_COLS.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={styles["num"]}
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
              <th scope="col" aria-sort={ariaSortFor(sortKey, sortDir, "buyFlow")}>
                <SortHeaderButton
                  label="Buy Flow"
                  colKey="buyFlow"
                  activeKey={sortKey}
                  dir={sortDir}
                  onClick={handleSortClick}
                />
              </th>
              <th scope="col">Signals</th>
              <th scope="col" className={styles["num"]}>
                <span className={styles["srOnly"]}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ pool, evaluation, extraPools }) => {
              const intel =
                pool.baseTokenMint !== null ? (intelByMint[pool.baseTokenMint] ?? null) : null;
              const isLoadingIntel =
                pool.baseTokenMint !== null && loadingMints.has(pool.baseTokenMint);
              return (
                <ScreenerPoolRow
                  key={pool.poolAddress}
                  pool={pool}
                  evaluation={evaluation}
                  extraPools={extraPools}
                  isOpen={expandedPool === pool.poolAddress}
                  intel={intel}
                  isLoadingIntel={isLoadingIntel}
                  onToggleInspect={toggleInspect}
                  onOpenAlert={onOpenAlert}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
