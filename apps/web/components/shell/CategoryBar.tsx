"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useBookmarks } from "../../lib/market/bookmarks";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./CategoryBar.module.css";
import {
  ADD_TO_WATCHLIST_HREF,
  DISCOVER_TABS,
  FULL_WATCHLIST_HREF,
  resolveCategoryTabHref,
  TOKEN_BY_MINT,
  TYPE_TABS,
  WATCHLIST_SLOTS,
} from "./category-tabs";

function LineIcon({
  children,
  className,
  size = 14,
}: {
  children: ReactNode;
  className?: string | undefined;
  size?: number;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function useHorizontalRow(rowRef: RefObject<HTMLDivElement | null>) {
  const [more, setMore] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = rowRef.current;
    if (el === null) return;
    const max = el.scrollWidth - el.clientWidth;
    const next = { left: el.scrollLeft > 1, right: el.scrollLeft < max - 1 };
    setMore((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, [rowRef]);

  useEffect(() => {
    const el = rowRef.current;
    if (el === null) return;
    measure();
    const onWheel = (event: WheelEvent) => {
      if (event.defaultPrevented || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (
        max <= 0 ||
        (event.deltaY < 0 && el.scrollLeft <= 0) ||
        (event.deltaY > 0 && el.scrollLeft >= max)
      ) {
        return;
      }
      event.preventDefault();
      el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + event.deltaY));
    };
    el.addEventListener("scroll", measure, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      el.removeEventListener("wheel", onWheel);
      ro?.disconnect();
    };
  }, [rowRef, measure]);

  const step = (dir: -1 | 1) => {
    const el = rowRef.current;
    if (el === null) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    el.scrollBy({
      left: dir * Math.round(el.clientWidth * 0.7),
      behavior: calm ? "auto" : "smooth",
    });
  };
  return { more, step };
}

/**
 * Second header row: Discover (Trending, Hot, New), Type (Tokens, Stablecoins, Memes, LSTs),
 * and Watchlist (bookmarked tokens + Add / More), flush on the header's bottom hairline.
 */
export function CategoryBar({ pathname: pathnameProp }: { pathname?: string | null }) {
  const hookPath = usePathname();
  const pathname = pathnameProp === undefined ? hookPath : pathnameProp;
  const { ids } = useBookmarks();
  const rowRef = useRef<HTMLDivElement>(null);
  const { more, step } = useHorizontalRow(rowRef);

  const savedTokens = Array.from(ids).flatMap((mint) => {
    const token = TOKEN_BY_MINT.get(mint);
    return token === undefined ? [] : [token];
  });
  const overflow = savedTokens.length >= WATCHLIST_SLOTS;
  const shown = overflow ? savedTokens.slice(0, WATCHLIST_SLOTS - 1) : savedTokens;
  const active = shown.some((t) => tokenPath(t.symbol) === pathname)
    ? pathname
    : resolveCategoryTabHref(pathname);

  return (
    <nav className={styles["bar"]} aria-label="Categories">
      <div className={styles["edgeWrap"]}>
        <div className={styles["scroll"]} ref={rowRef}>
          <section className={styles["group"]} aria-label="Discover">
            <div className={styles["row"]}>
              {DISCOVER_TABS.map((tab) => (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={cx(styles["tab"], tab.href === active && styles["tabOn"])}
                  aria-current={tab.href === active ? "page" : undefined}
                  prefetch={false}
                >
                  {tab.label}
                  {tab.badges.length > 0 ? (
                    <span className={styles["badgeStack"]} aria-hidden="true">
                      {tab.badges.map((token) => (
                        <span key={token.mint} className={styles["badgeItem"]}>
                          <TokenLogo
                            url={token.logoUrl}
                            mint={token.mint}
                            symbol={token.symbol}
                            size={18}
                          />
                        </span>
                      ))}
                    </span>
                  ) : null}
                </Link>
              ))}
            </div>
          </section>

          <section className={styles["group"]} aria-label="Type">
            <span className={styles["groupIcon"]} title="Type" aria-hidden="true">
              <LineIcon className={styles["groupIconSvg"]} size={14}>
                <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
                <circle cx="16.8" cy="7.2" r="3.3" />
                <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
                <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="3.25" />
              </LineIcon>
            </span>
            <div className={styles["row"]}>
              {TYPE_TABS.map((tab) => (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={cx(styles["tab"], tab.href === active && styles["tabOn"])}
                  aria-current={tab.href === active ? "page" : undefined}
                  prefetch={false}
                >
                  {tab.label}
                </Link>
              ))}
            </div>
          </section>

          <section className={styles["group"]} aria-label="Watchlist">
            <span className={styles["groupIcon"]} title="Watchlist" aria-hidden="true">
              <LineIcon className={styles["groupIconSvg"]} size={14}>
                <path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.2-6.5 4.2v-16a1 1 0 0 1 1-1z" />
              </LineIcon>
            </span>
            <div className={styles["row"]}>
              {shown.map((token) => {
                const href = tokenPath(token.symbol);
                return (
                  <Link
                    key={token.mint}
                    href={href}
                    className={cx(styles["chip"], href === active && styles["chipOn"])}
                    aria-current={href === active ? "page" : undefined}
                    prefetch={false}
                  >
                    <TokenLogo
                      url={token.logoUrl}
                      mint={token.mint}
                      symbol={token.symbol}
                      size={18}
                    />
                    {token.symbol}
                  </Link>
                );
              })}
              <Link
                href={overflow ? FULL_WATCHLIST_HREF : ADD_TO_WATCHLIST_HREF}
                className={cx(styles["chip"], styles["addChip"])}
                aria-label={
                  overflow
                    ? `Your whole watchlist (${savedTokens.length} tokens)`
                    : "Add to watchlist"
                }
                prefetch={false}
              >
                <LineIcon className={styles["addIcon"]} size={18}>
                  <circle cx="12" cy="12" r="10" strokeDasharray="3 2.6" />
                  {overflow ? (
                    <>
                      <circle cx="7.6" cy="12" r="0.6" />
                      <circle cx="12" cy="12" r="0.6" />
                      <circle cx="16.4" cy="12" r="0.6" />
                    </>
                  ) : (
                    <path d="M12 7.5v9M7.5 12h9" />
                  )}
                </LineIcon>
                {overflow ? "More" : "Add"}
              </Link>
            </div>
          </section>
        </div>

        {(["left", "right"] as const).map((side) => (
          <button
            key={side}
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className={cx(
              styles["edgeArrow"],
              side === "left" ? styles["edgeLeft"] : styles["edgeRight"],
              more[side] && styles["edgeOn"],
            )}
            onClick={() => step(side === "left" ? -1 : 1)}
          >
            <LineIcon className={styles["edgeArrowIcon"]} size={14}>
              <path d={side === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
            </LineIcon>
          </button>
        ))}
      </div>
    </nav>
  );
}
