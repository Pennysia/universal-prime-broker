"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import exploreStyles from "../home/Explore.module.css";
import { type ExploreSort, MarketSearch, SortMenu } from "../home/MarketTools";
import { setHeaderSuppressed } from "../shell/useHeaderScroll";
import styles from "./ExplorePage.module.css";
import {
  EXPLORE_CATEGORY_CHIPS,
  EXPLORE_FEED_TABS,
  type ExploreCategoryFilter,
  type ExploreFeedTab,
} from "./explore-page-logic";

function SvgIcon({
  size,
  strokeWidth = 2,
  className,
  children,
}: {
  readonly size: number;
  readonly strokeWidth?: number;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export interface ExploreToolbarProps {
  readonly feed: ExploreFeedTab;
  readonly category: ExploreCategoryFilter;
  readonly query: string;
  readonly activeSort: ExploreSort;
  readonly view: "grid" | "list";
  readonly verifiedOnly: boolean;
  readonly onSelectFeed: (next: ExploreFeedTab) => void;
  readonly onSelectCategory: (next: ExploreCategoryFilter) => void;
  readonly onQuery: (next: string) => void;
  readonly onSort: (next: ExploreSort) => void;
  readonly onView: (next: "grid" | "list") => void;
  readonly onVerifiedOnly: (next: boolean) => void;
}

function ExploreCategoryDropdown({
  value,
  onChange,
}: {
  readonly value: ExploreCategoryFilter;
  readonly onChange: (next: ExploreCategoryFilter) => void;
}) {
  const { open, setOpen, toggle, ref, hoverProps } = usePopover({ hover: true });
  const presence = usePresence(open);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = EXPLORE_CATEGORY_CHIPS.find((c) => c.id === value) ?? EXPLORE_CATEGORY_CHIPS[0];
  const isFiltered = value !== "all";
  const displayLabel = isFiltered ? (current?.label ?? "All") : "All";

  return (
    <div ref={ref} className={styles["catDropWrap"]} {...hoverProps}>
      <button
        ref={triggerRef}
        type="button"
        className={cx(
          styles["catDropBtn"],
          isFiltered && styles["catDropBtnActive"],
          open && styles["catDropBtnOpen"],
        )}
        aria-label={`Category: ${current?.label ?? "All categories"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <SvgIcon size={14} className={styles["catDropIcon"] ?? ""}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
        </SvgIcon>
        <span className={styles["catDropPrefix"]}>Category</span>
        <span className={styles["catDropValue"]}>{displayLabel}</span>
        <SvgIcon
          size={13}
          strokeWidth={2.2}
          className={cx(styles["catDropChev"], open && styles["catDropChevOpen"])}
        >
          <path d="M6 9l6 6 6-6" />
        </SvgIcon>
      </button>

      {presence.mounted ? (
        <div
          className={cx(exploreStyles["sortMenu"], styles["catDropMenu"])}
          role="menu"
          aria-label="Filter tokens by category"
          data-dropdown="down"
          data-state={presence.state}
        >
          {EXPLORE_CATEGORY_CHIPS.map((opt) => {
            const active = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={cx(exploreStyles["sortItem"], active && exploreStyles["sortItemActive"])}
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <span>{opt.label}</span>
                {active ? (
                  <SvgIcon size={15} strokeWidth={2.2} className={exploreStyles["sortTick"] ?? ""}>
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </SvgIcon>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Single sticky `/explore` toolbar combining discovery tabs, a visually distinct Category
 * dropdown filter, search/sort/layout tools, and the far-right Verified only checkbox.
 * Suppresses the global navbar while stuck so the toolbar cleanly acts as the top nav.
 */
export function ExploreToolbar({
  feed,
  category,
  query,
  activeSort,
  view,
  verifiedOnly,
  onSelectFeed,
  onSelectCategory,
  onQuery,
  onSort,
  onView,
  onVerifiedOnly,
}: ExploreToolbarProps) {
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
      <div ref={sentinelRef} className={styles["stickySentinel"]} aria-hidden="true" />
      <div
        className={cx(styles["stickyBar"], stuck && styles["stickyBarStuck"])}
        data-stuck={stuck ? "true" : undefined}
      >
        <div className={styles["barLeft"]}>
          <div className={styles["feedTabs"]} role="tablist" aria-label="Token discovery feeds">
            {EXPLORE_FEED_TABS.map((tab) => {
              const active = feed === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={cx(styles["feedTab"], active && styles["feedTabActive"])}
                  onClick={() => onSelectFeed(tab.id)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <span className={styles["barDivider"]} aria-hidden="true" />

          <ExploreCategoryDropdown value={category} onChange={onSelectCategory} />
        </div>

        <div className={styles["tools"]}>
          <MarketSearch query={query} onQuery={onQuery} />
          <SortMenu sort={activeSort} onSort={onSort} />
          <fieldset className={exploreStyles["toggle"]} aria-label="Token layout">
            <button
              type="button"
              className={cx(
                exploreStyles["toggleBtn"],
                view === "grid" && exploreStyles["toggleActive"],
              )}
              aria-label="Grid view"
              aria-pressed={view === "grid"}
              onClick={() => onView("grid")}
            >
              <SvgIcon size={18} strokeWidth={1.8}>
                <rect x="4" y="4" width="7" height="7" rx="1.5" />
                <rect x="13" y="4" width="7" height="7" rx="1.5" />
                <rect x="4" y="13" width="7" height="7" rx="1.5" />
                <rect x="13" y="13" width="7" height="7" rx="1.5" />
              </SvgIcon>
            </button>
            <button
              type="button"
              className={cx(
                exploreStyles["toggleBtn"],
                view === "list" && exploreStyles["toggleActive"],
              )}
              aria-label="List view"
              aria-pressed={view === "list"}
              onClick={() => onView("list")}
            >
              <SvgIcon size={18} strokeWidth={1.8}>
                <path d="M4 6h16M4 12h16M4 18h16" />
              </SvgIcon>
            </button>
          </fieldset>

          <span className={styles["barDivider"]} aria-hidden="true" />

          <label
            className={cx(styles["verifiedToggle"], verifiedOnly && styles["verifiedToggleOn"])}
          >
            <input
              type="checkbox"
              className={styles["verifiedInput"]}
              checked={verifiedOnly}
              onChange={(e) => onVerifiedOnly(e.target.checked)}
            />
            <span className={styles["verifiedBox"]} aria-hidden="true">
              {verifiedOnly ? (
                <SvgIcon size={11} strokeWidth={3.2}>
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </SvgIcon>
              ) : null}
            </span>
            <span className={styles["verifiedLabel"]}>Verified only</span>
          </label>
        </div>
      </div>
    </>
  );
}
