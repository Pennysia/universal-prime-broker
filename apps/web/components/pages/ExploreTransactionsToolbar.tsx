"use client";

import { useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { CategoryMenu } from "../home/MarketTools";
import { setHeaderSuppressed } from "../shell/useHeaderScroll";
import explorePageStyles from "./ExplorePage.module.css";
import styles from "./ExploreTransactions.module.css";
import type { MinSizeFilter, SideFilter } from "./explore-transactions";

export interface ExploreTransactionsToolbarProps {
  readonly tokenOptions: readonly { readonly id: string; readonly label: string }[];
  readonly selectedMint: string;
  readonly side: SideFilter;
  readonly minUsd: MinSizeFilter;
  readonly loading: boolean;
  readonly onSelectMint: (mint: string) => void;
  readonly onSelectSide: (side: SideFilter) => void;
  readonly onSelectMinUsd: (minUsd: MinSizeFilter) => void;
  readonly onRefresh: () => void;
}

/**
 * Sticky Transactions category toolbar sharing ExploreToolbar's exact sticky sentinel,
 * capsule sizing, mobile CategoryMenu dropdown, and vertical rhythm.
 */
export function ExploreTransactionsToolbar({
  tokenOptions,
  selectedMint,
  side,
  minUsd,
  loading,
  onSelectMint,
  onSelectSide,
  onSelectMinUsd,
  onRefresh,
}: ExploreTransactionsToolbarProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    let frame = 0;
    const syncStuck = () => {
      frame = 0;
      const el = sentinelRef.current;
      if (!el) return;
      const nextStuck = el.getBoundingClientRect().top <= 0;
      setStuck(nextStuck);
      setHeaderSuppressed(nextStuck);
    };
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(syncStuck);
    };
    syncStuck();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
      setHeaderSuppressed(false);
    };
  }, []);

  return (
    <>
      <div ref={sentinelRef} className={explorePageStyles["stickySentinel"]} aria-hidden="true" />
      <div
        className={cx(explorePageStyles["stickyBar"], stuck && explorePageStyles["stickyBarStuck"])}
        data-stuck={stuck ? "true" : undefined}
      >
        <div className={explorePageStyles["barLeft"]}>
          <CategoryMenu options={tokenOptions} value={selectedMint} onChange={onSelectMint} />
          <fieldset
            className={explorePageStyles["catCapsules"]}
            aria-label="Filter transactions by token"
          >
            {tokenOptions.map((opt) => {
              const active = selectedMint === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  className={cx(
                    explorePageStyles["catCapsule"],
                    active && explorePageStyles["catCapsuleActive"],
                  )}
                  onClick={() => onSelectMint(opt.id)}
                >
                  {opt.label}
                </button>
              );
            })}
          </fieldset>
        </div>

        <div className={cx(explorePageStyles["tools"], styles["txTools"])}>
          <fieldset className={styles["seg"]} aria-label="Filter by trade side">
            {(
              [
                ["all", "All"],
                ["buy", "Buys"],
                ["sell", "Sells"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={cx(styles["segBtn"], side === id && styles["segBtnActive"])}
                aria-pressed={side === id}
                onClick={() => onSelectSide(id)}
              >
                {label}
              </button>
            ))}
          </fieldset>

          <fieldset className={styles["seg"]} aria-label="Filter by minimum size">
            {(
              [
                [0, "Any"],
                [1000, "≥ $1K"],
                [10000, "≥ $10K"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={cx(styles["segBtn"], minUsd === val && styles["segBtnActive"])}
                aria-pressed={minUsd === val}
                onClick={() => onSelectMinUsd(val)}
              >
                {label}
              </button>
            ))}
          </fieldset>

          <button
            type="button"
            className={cx(styles["refreshIconBtn"], loading && styles["refreshIconSpin"])}
            aria-label={loading ? "Refreshing transactions" : "Refresh transactions"}
            title="Refresh"
            disabled={loading}
            onClick={onRefresh}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          </button>
        </div>
      </div>
    </>
  );
}
