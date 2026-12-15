"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./ExplorePage.module.css";
import { EXPLORE_SECTION_TABS, type ExploreSectionTab } from "./explore-page-logic";

export interface ExploreSectionTabsProps {
  readonly active: ExploreSectionTab;
  readonly onSelect: (tab: ExploreSectionTab) => void;
}

const SCROLL_STEP_PX = 220;

/** Horizontally scrollable Explore title tabs with automatic left/right scroll arrows on overflow. */
export function ExploreSectionTabs({ active, onSelect }: ExploreSectionTabsProps) {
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
            aria-label="Scroll explore tabs left"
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
        aria-label="Explore sections"
      >
        {EXPLORE_SECTION_TABS.map((tab) => (
          <Fragment key={tab.id}>
            {tab.id === "markets" || tab.id === "providers" ? (
              <span className={styles["sectionDivider"]} aria-hidden="true" />
            ) : null}
            <button
              type="button"
              role="tab"
              aria-selected={active === tab.id}
              className={cx(styles["sectionTab"], active === tab.id && styles["sectionTabActive"])}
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
          </Fragment>
        ))}
      </div>

      {canRight ? (
        <div className={cx(styles["sectionArrowFade"], styles["sectionArrowRight"])}>
          <button
            type="button"
            className={styles["sectionArrowBtn"]}
            aria-label="Scroll explore tabs right"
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
