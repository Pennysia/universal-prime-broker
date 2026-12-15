"use client";

import { cx } from "../../lib/ui/cx";
import { SortTriangles } from "../ui/SortTriangles";
import styles from "./TokenList.module.css";
import {
  LIST_SORT_LABELS,
  LIST_SORT_TITLES,
  type ListColumnSort,
  type ListSortKey,
} from "./token-list-sort";

function SortHead({
  col,
  className,
  sort,
  onSort,
}: {
  readonly col: ListSortKey;
  readonly className?: string;
  readonly sort: ListColumnSort | null;
  readonly onSort: ((key: ListSortKey) => void) | undefined;
}) {
  const label = LIST_SORT_LABELS[col];
  const fullTitle = LIST_SORT_TITLES[col];
  if (onSort === undefined) {
    return (
      <span className={cx(styles["end"], className)} title={fullTitle}>
        {label}
      </span>
    );
  }
  const active = sort?.key === col;
  const dirLabel = active ? (sort?.dir === "asc" ? ", smallest first" : ", biggest first") : "";
  return (
    <span className={cx(styles["end"], className)}>
      <button
        type="button"
        className={cx(styles["sortBtn"], active && styles["sortBtnActive"])}
        aria-pressed={active}
        aria-label={`Sort by ${label}${dirLabel}`}
        title={fullTitle}
        onClick={() => onSort(col)}
      >
        <span>{label}</span>
        <SortTriangles dir={active ? (sort?.dir ?? null) : null} />
      </button>
    </span>
  );
}

/** 12-column sortable header row for TokenList (merged Token/rank sort, inline sparkline, OI, Funding). */
export function TokenListHeader({
  hasLaunchpad,
  sort,
  onSort,
}: {
  readonly hasLaunchpad: boolean;
  readonly sort: ListColumnSort | null;
  readonly onSort: ((key: ListSortKey) => void) | undefined;
}) {
  const rankActive = sort === null || sort.key === "rank";
  const rankDir = sort === null ? "asc" : sort.key === "rank" ? sort.dir : null;

  return (
    <div className={cx(styles["row"], styles["head"])}>
      <span className={styles["bookmarkSlot"]} aria-hidden="true" />
      <span className={styles["tokenHead"]}>
        {onSort !== undefined ? (
          <button
            type="button"
            className={cx(
              styles["sortBtn"],
              styles["rankSortBtn"],
              rankActive && styles["sortBtnActive"],
            )}
            aria-pressed={rankActive}
            aria-label={`Sort by Token${rankDir === "desc" ? ", last to first" : ", first to last"}`}
            onClick={() => onSort("rank")}
          >
            <span>Token</span>
            <SortTriangles dir={rankDir} />
          </button>
        ) : (
          "Token"
        )}
      </span>
      <SortHead col="price" sort={sort} onSort={onSort} />
      {hasLaunchpad ? (
        <span className={styles["end"]}>Safety</span>
      ) : (
        <SortHead col="change24h" sort={sort} onSort={onSort} />
      )}
      {(["marketCap", "volume24h", "liquidity", "openInterest", "funding"] as const).map((col) => (
        <SortHead
          key={col}
          col={col}
          className={styles["hideMd"] ?? ""}
          sort={sort}
          onSort={onSort}
        />
      ))}
      {(["buyShare", "holders"] as const).map((col) => (
        <SortHead
          key={col}
          col={col}
          className={cx(styles["hideMd"], styles["hideLg"])}
          sort={sort}
          onSort={onSort}
        />
      ))}
      <span className={cx(styles["end"], styles["hideMd"], styles["hideLg"])}>Providers</span>
    </div>
  );
}
