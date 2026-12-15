"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { TOKEN_CATEGORIES } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import exploreStyles from "../home/Explore.module.css";
import { CategoryMenu, type ExploreSort, MarketSearch, SortMenu } from "../home/MarketTools";
import { setHeaderSuppressed } from "../shell/useHeaderScroll";
import styles from "./ExplorePage.module.css";
import type { ExploreCategoryFilter } from "./explore-page-logic";

const CAPSULE_CATEGORIES: readonly {
  readonly id: ExploreCategoryFilter;
  readonly label: string;
}[] = [{ id: "all", label: "All" }, ...TOKEN_CATEGORIES.map((c) => ({ id: c.id, label: c.label }))];

function SvgIcon({
  size,
  strokeWidth = 2,
  children,
}: {
  readonly size: number;
  readonly strokeWidth?: number;
  readonly children: ReactNode;
}) {
  return (
    <svg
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

export interface ExploreToolbarProps<T extends string = ExploreCategoryFilter> {
  readonly category: T;
  readonly categories?: readonly { readonly id: T; readonly label: string }[];
  readonly categoriesLabel?: string;
  readonly query?: string;
  readonly activeSort?: ExploreSort;
  readonly view?: "grid" | "list";
  readonly verifiedOnly?: boolean;
  readonly onSelectCategory: (next: T) => void;
  readonly onQuery?: (next: string) => void;
  readonly onSort?: (next: ExploreSort) => void;
  readonly onView?: (next: "grid" | "list") => void;
  readonly onVerifiedOnly?: (next: boolean) => void;
}

/**
 * Sticky `/explore` toolbar with the original capsule category menu spanning on the left,
 * search/sort/layout tools, and the far-right Verified only checkbox.
 * Suppresses the global navbar while stuck at top so it cleanly serves as the active nav bar.
 */
export function ExploreToolbar<T extends string = ExploreCategoryFilter>({
  category,
  categories,
  categoriesLabel = "Filter tokens by category",
  query,
  activeSort,
  view,
  verifiedOnly,
  onSelectCategory,
  onQuery,
  onSort,
  onView,
  onVerifiedOnly,
}: ExploreToolbarProps<T>) {
  const options = (categories ?? CAPSULE_CATEGORIES) as readonly {
    readonly id: T;
    readonly label: string;
  }[];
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
          <CategoryMenu options={options} value={category} onChange={onSelectCategory} />
          <fieldset className={styles["catCapsules"]} aria-label={categoriesLabel}>
            {options.map((chip) => {
              const active = category === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  className={cx(styles["catCapsule"], active && styles["catCapsuleActive"])}
                  onClick={() => onSelectCategory(chip.id)}
                >
                  {chip.label}
                </button>
              );
            })}
          </fieldset>
        </div>

        {onQuery !== undefined ||
        (activeSort !== undefined && onSort !== undefined) ||
        (view !== undefined && onView !== undefined) ||
        onVerifiedOnly !== undefined ? (
          <div className={styles["tools"]}>
            {onQuery !== undefined ? <MarketSearch query={query ?? ""} onQuery={onQuery} /> : null}
            {activeSort !== undefined && onSort !== undefined ? (
              <SortMenu sort={activeSort} onSort={onSort} />
            ) : null}
            {view !== undefined && onView !== undefined ? (
              <fieldset
                className={cx(
                  exploreStyles["toggle"],
                  view === "list" && exploreStyles["toggleList"],
                  styles["layoutToggle"],
                )}
                data-active={view}
                aria-label="Token layout"
              >
                <button
                  type="button"
                  className={cx(
                    exploreStyles["toggleBtn"],
                    styles["layoutToggleBtn"],
                    view === "grid" && exploreStyles["toggleActive"],
                  )}
                  aria-label="Grid view"
                  aria-pressed={view === "grid"}
                  onClick={() => onView(view === "grid" ? "list" : "grid")}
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
                    styles["layoutToggleBtn"],
                    view === "list" && exploreStyles["toggleActive"],
                  )}
                  aria-label="List view"
                  aria-pressed={view === "list"}
                  onClick={() => onView(view === "grid" ? "list" : "grid")}
                >
                  <SvgIcon size={18} strokeWidth={1.8}>
                    <path d="M4 6h16M4 12h16M4 18h16" />
                  </SvgIcon>
                </button>
              </fieldset>
            ) : null}

            {onVerifiedOnly !== undefined &&
            (onQuery !== undefined || onSort !== undefined || onView !== undefined) ? (
              <span className={styles["barDivider"]} aria-hidden="true" />
            ) : null}

            {onVerifiedOnly !== undefined ? (
              <label
                className={cx(styles["verifiedToggle"], verifiedOnly && styles["verifiedToggleOn"])}
              >
                <input
                  type="checkbox"
                  className={styles["verifiedInput"]}
                  checked={verifiedOnly === true}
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
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
