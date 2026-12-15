"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./MarketsHub.module.css";

export type MarketsSectionId =
  | "overview"
  | "discover"
  | "universe"
  | "pools"
  | "rwa"
  | "treasuries"
  | "calendar"
  | "news";

export const MARKETS_SECTIONS: readonly {
  readonly id: MarketsSectionId;
  readonly label: string;
}[] = [
  { id: "overview", label: "Overview" },
  { id: "discover", label: "Discover" },
  { id: "universe", label: "Universe" },
  { id: "pools", label: "DEX Pools" },
  { id: "rwa", label: "RWAs" },
  { id: "treasuries", label: "Treasuries" },
  { id: "calendar", label: "Calendar" },
  { id: "news", label: "News" },
];

export interface MarketsSectionTabsProps {
  readonly active: MarketsSectionId;
  readonly onSelect: (tab: MarketsSectionId) => void;
}

const SCROLL_STEP_PX = 220;

/** Horizontally scrollable Markets title tabs matching Explore's typography, spacing, and overflow arrows. */
export function MarketsSectionTabs({ active, onSelect }: MarketsSectionTabsProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const syncArrows = useCallback(() => {
    const el = railRef.current;
    if (el === null) return;
    setCanLeft(el.scrollLeft > 2);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    const el = railRef.current;
    if (el === null) return;
    syncArrows();
    el.addEventListener("scroll", syncArrows, { passive: true });
    window.addEventListener("resize", syncArrows, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncArrows) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", syncArrows);
      window.removeEventListener("resize", syncArrows);
      ro?.disconnect();
    };
  }, [syncArrows]);

  const scrollBy = (delta: number) => {
    railRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  return (
    <div className={styles["sectionTabsWrap"]}>
      {canLeft ? (
        <div className={cx(styles["sectionArrowFade"], styles["sectionArrowLeft"])}>
          <button
            type="button"
            className={styles["sectionArrowBtn"]}
            aria-label="Scroll market tabs left"
            onClick={() => scrollBy(-SCROLL_STEP_PX)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
        </div>
      ) : null}

      <div
        ref={railRef}
        className={styles["sectionTabs"]}
        role="tablist"
        aria-label="Market sections"
      >
        {MARKETS_SECTIONS.map((tab) => {
          const isActive = active === tab.id;
          return (
            <button
              key={tab.id}
              id={`markets-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`markets-panel-${tab.id}`}
              className={cx(styles["sectionTab"], isActive && styles["sectionTabActive"])}
              onClick={(e) => {
                onSelect(tab.id);
                e.currentTarget.scrollIntoView({
                  behavior: "smooth",
                  block: "nearest",
                  inline: "nearest",
                });
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {canRight ? (
        <div className={cx(styles["sectionArrowFade"], styles["sectionArrowRight"])}>
          <button
            type="button"
            className={styles["sectionArrowBtn"]}
            aria-label="Scroll market tabs right"
            onClick={() => scrollBy(SCROLL_STEP_PX)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      ) : null}
    </div>
  );
}
