"use client";

import { useEffect, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Screener.module.css";
import { formatUpdatedAgo, type PoolViewOptions } from "./screener-view";

export interface ScreenerViewBarProps {
  readonly view: PoolViewOptions;
  readonly shownCount: number;
  readonly totalCount: number;
  readonly observedAt: number | null;
  readonly loading: boolean;
  readonly onChangeView: (next: PoolViewOptions) => void;
  readonly onRefresh: () => void;
}

/** Compact client-side view toggles (0 API calls) and freshness/refresh control. */
export function ScreenerViewBar({
  view,
  shownCount,
  totalCount,
  observedAt,
  loading,
  onChangeView,
  onRefresh,
}: ScreenerViewBarProps) {
  const [nowMs, setNowMs] = useState<number>(() => observedAt ?? Date.now());

  useEffect(() => {
    if (observedAt === null) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [observedAt]);

  const updatedLabel = formatUpdatedAgo(observedAt, nowMs);

  return (
    <div className={styles["viewBar"]}>
      <div className={styles["viewToggles"]}>
        <button
          type="button"
          aria-pressed={view.uniqueTokens}
          className={cx(styles["viewChip"], view.uniqueTokens && styles["viewChipActive"])}
          onClick={() => onChangeView({ ...view, uniqueTokens: !view.uniqueTokens })}
        >
          <span className={styles["viewDot"]} aria-hidden="true" />
          <span>1 per token</span>
        </button>
        <button
          type="button"
          aria-pressed={view.hideStables}
          className={cx(styles["viewChip"], view.hideStables && styles["viewChipActive"])}
          onClick={() => onChangeView({ ...view, hideStables: !view.hideStables })}
        >
          <span className={styles["viewDot"]} aria-hidden="true" />
          <span>Hide stables</span>
        </button>
        <button
          type="button"
          aria-pressed={view.actionableOnly}
          className={cx(styles["viewChip"], view.actionableOnly && styles["viewChipActive"])}
          onClick={() => onChangeView({ ...view, actionableOnly: !view.actionableOnly })}
        >
          <span className={styles["viewDot"]} aria-hidden="true" />
          <span>Actionable only</span>
        </button>
        {totalCount > 0 && shownCount !== totalCount ? (
          <span className={styles["viewCount"]}>
            Showing {shownCount} of {totalCount}
          </span>
        ) : null}
      </div>

      <div className={styles["viewMeta"]}>
        {updatedLabel ? (
          <span className={styles["updatedText"]}>Updated {updatedLabel}</span>
        ) : null}
        <button
          type="button"
          className={styles["refreshBtn"]}
          disabled={loading}
          onClick={onRefresh}
          aria-label="Refresh screener pools"
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
          </svg>
          <span>{loading ? "Refreshing…" : "Refresh"}</span>
        </button>
      </div>
    </div>
  );
}

export interface ScreenerPagerProps {
  readonly page: number;
  readonly maxPage?: number;
  readonly rawCount: number;
  readonly loading: boolean;
  readonly onPageChange: (page: number) => void;
}

/** On-demand pagination footer for pages 1–5 (up to 100 live pools). */
export function ScreenerPager({
  page,
  maxPage = 5,
  rawCount,
  loading,
  onPageChange,
}: ScreenerPagerProps) {
  if (rawCount === 0 && page === 1) return null;
  const canPrev = page > 1 && !loading;
  const canNext = page < maxPage && rawCount >= 20 && !loading;

  return (
    <nav className={styles["pagerBar"]} aria-label="Screener pagination">
      <button
        type="button"
        className={styles["pagerBtn"]}
        disabled={!canPrev}
        onClick={() => onPageChange(page - 1)}
      >
        ← Prev
      </button>
      <span className={styles["pagerText"]}>
        Page {page} of {maxPage}
      </span>
      <button
        type="button"
        className={styles["pagerBtn"]}
        disabled={!canNext}
        onClick={() => onPageChange(page + 1)}
      >
        Next →
      </button>
    </nav>
  );
}
