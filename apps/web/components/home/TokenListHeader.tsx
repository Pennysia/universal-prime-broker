"use client";

import { cx } from "../../lib/ui/cx";
import { SortTriangles } from "../ui/SortTriangles";
import styles from "./TokenList.module.css";
import { LIST_SORT_LABELS, type ListColumnSort, type ListSortKey } from "./token-list-sort";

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
  if (onSort === undefined) {
    return <span className={cx(styles["end"], className)}>{label}</span>;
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
        onClick={() => onSort(col)}
      >
        <span>{label}</span>
        <SortTriangles dir={active ? (sort?.dir ?? null) : null} />
      </button>
    </span>
  );
}

/** Optional Score legend + sortable column header row for `TokenList`. */
export function TokenListHeader({
  rowCls,
  sort,
  onSort,
  onResetSort,
  hasLaunchpad,
  showScoreAndAge,
}: {
  readonly rowCls: string;
  readonly sort: ListColumnSort | null;
  readonly onSort: ((key: ListSortKey) => void) | undefined;
  readonly onResetSort: (() => void) | undefined;
  readonly hasLaunchpad: boolean;
  readonly showScoreAndAge: boolean;
}) {
  return (
    <>
      {showScoreAndAge ? (
        <div className={styles["scoreLegend"]}>
          <span>
            <strong className={styles["scoreLegendTitle"]}>Score (0–100)</strong> — liquidity, 24h
            volume, buy flow &amp; pool maturity
          </span>
          <span className={styles["scoreLegendScale"]}>
            <span className={styles["scoreGood"]}>70+</span> Strong ·{" "}
            <span className={styles["scoreWarn"]}>45–69</span> Watch ·{" "}
            <span className={styles["scoreBad"]}>&lt;45</span> High risk
          </span>
        </div>
      ) : null}
      <div className={cx(rowCls, styles["head"])}>
        <span aria-hidden="true" />
        <span className={styles["hideSm"]}>
          {onResetSort !== undefined ? (
            <button
              type="button"
              className={cx(
                styles["sortBtn"],
                styles["rankSortBtn"],
                sort === null && styles["sortBtnActive"],
              )}
              aria-label="Reset sort to default order"
              title="Reset to default order"
              onClick={onResetSort}
            >
              <span>#</span>
              <SortTriangles dir={sort === null ? "asc" : null} />
            </button>
          ) : (
            "#"
          )}
        </span>
        <span>Token</span>
        {showScoreAndAge ? (
          <SortHead col="score" className={styles["hideSm"] ?? ""} sort={sort} onSort={onSort} />
        ) : null}
        <SortHead col="price" sort={sort} onSort={onSort} />
        <SortHead col="change24h" sort={sort} onSort={onSort} />
        {(["marketCap", "volume24h", "buyShare", "liquidity"] as const).map((col) => (
          <SortHead
            key={col}
            col={col}
            className={styles["hideMd"] ?? ""}
            sort={sort}
            onSort={onSort}
          />
        ))}
        {showScoreAndAge ? (
          <SortHead col="age" className={styles["hideMd"] ?? ""} sort={sort} onSort={onSort} />
        ) : null}
        <SortHead
          col="holders"
          className={cx(styles["hideMd"], styles["hideLg"])}
          sort={sort}
          onSort={onSort}
        />
        <span className={cx(styles["end"], styles["hideSm"])}>
          {hasLaunchpad ? "Safety" : "Chart"}
        </span>
        <span className={cx(styles["end"], styles["hideMd"], styles["hideLg"])}>Providers</span>
      </div>
    </>
  );
}
