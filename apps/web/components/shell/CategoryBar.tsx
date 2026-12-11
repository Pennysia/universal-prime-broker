"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useBookmarks } from "../../lib/market/bookmarks";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./CategoryBar.module.css";
import { isCurrent } from "./NavLinks";

const DISCOVER_TABS = [
  { href: "/", label: "Trending" },
  { href: "/category/hot", label: "Hot" },
  { href: "/new-tokens", label: "New" },
  { href: "/swap", label: "Swap" },
  { href: "/perps", label: "Perps" },
  { href: "/compare", label: "Compare" },
  { href: "/providers", label: "Providers" },
  { href: "/report", label: "Report" },
] as const;

const TYPE_TABS = [
  { href: "/category/tokens", label: "Tokens" },
  { href: "/category/stables", label: "Stablecoins" },
  { href: "/category/memes", label: "Memes" },
  { href: "/category/lsts", label: "LSTs" },
] as const;

const QUICK_SYMBOLS = ["SOL", "USDC", "JUP", "BONK", "WIF", "mSOL"] as const;

const QUICK_TOKENS = QUICK_SYMBOLS.flatMap((symbol) => {
  const match = REVIEWED_TOKENS.find((token) => token.symbol === symbol);
  return match === undefined ? [] : [match];
});

const TOKEN_BY_MINT = new Map<string, (typeof REVIEWED_TOKENS)[number]>(
  REVIEWED_TOKENS.map((token) => [token.mint, token]),
);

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

function isDiscoverActive(href: string, pathname: string | null): boolean {
  if (href === "/") return pathname === "/" || pathname === "/category/trending";
  return isCurrent(href, pathname);
}

/**
 * Second header row: feeds & core sections, token categories ("Type"), and quick/watchlisted
 * token chips plus Watchlist — sitting flush on the header's bottom hairline with subtle
 * desktop edge-scroll arrows when overflowing.
 */
export function CategoryBar({ pathname: pathnameProp }: { pathname?: string | null }) {
  const hookPath = usePathname();
  const pathname = pathnameProp === undefined ? hookPath : pathnameProp;
  const { ids } = useBookmarks();
  const rowRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  const savedTokens = Array.from(ids).flatMap((mint) => {
    const token = TOKEN_BY_MINT.get(mint);
    return token === undefined ? [] : [token];
  });
  const chipTokens = savedTokens.length > 0 ? savedTokens.slice(0, 7) : QUICK_TOKENS;
  const watchlistActive = isCurrent("/bookmarks", pathname);

  const measure = useCallback(() => {
    const el = rowRef.current;
    if (el === null) return;
    const max = el.scrollWidth - el.clientWidth;
    const next = { left: el.scrollLeft > 1, right: el.scrollLeft < max - 1 };
    setMore((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, []);

  useEffect(() => {
    const el = rowRef.current;
    if (el === null) return;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, [measure]);

  useEffect(() => {
    const el = rowRef.current;
    if (el === null) return;
    const onWheel = (event: WheelEvent) => {
      if (event.defaultPrevented) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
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
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const step = (dir: -1 | 1) => {
    const el = rowRef.current;
    if (el === null) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    el.scrollBy({
      left: dir * Math.round(el.clientWidth * 0.7),
      behavior: calm ? "auto" : "smooth",
    });
  };

  return (
    <nav className={styles["bar"]} aria-label="Sections and tokens">
      <div className={styles["edgeWrap"]}>
        <div className={styles["scroll"]} ref={rowRef}>
          <section className={styles["group"]} aria-label="Discover">
            <div className={styles["row"]}>
              {DISCOVER_TABS.map((tab) => {
                const active = isDiscoverActive(tab.href, pathname);
                return (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    className={cx(styles["tab"], active && styles["tabOn"])}
                    aria-current={active ? "page" : undefined}
                    prefetch={false}
                  >
                    {tab.label}
                  </Link>
                );
              })}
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
              {TYPE_TABS.map((tab) => {
                const active = isCurrent(tab.href, pathname);
                return (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    className={cx(styles["tab"], active && styles["tabOn"])}
                    aria-current={active ? "page" : undefined}
                    prefetch={false}
                  >
                    {tab.label}
                  </Link>
                );
              })}
            </div>
          </section>

          <section className={styles["group"]} aria-label="Watchlist">
            <span className={styles["groupIcon"]} title="Watchlist" aria-hidden="true">
              <LineIcon className={styles["groupIconSvg"]} size={14}>
                <path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.2-6.5 4.2v-16a1 1 0 0 1 1-1z" />
              </LineIcon>
            </span>
            <div className={styles["chips"]}>
              {chipTokens.map((token) => {
                const href = tokenPath(token.symbol);
                const active = pathname === href;
                return (
                  <Link
                    key={token.mint}
                    href={href}
                    className={cx(styles["chip"], active && styles["chipOn"])}
                    aria-current={active ? "page" : undefined}
                    prefetch={false}
                  >
                    <TokenLogo
                      url={token.logoUrl}
                      mint={token.mint}
                      symbol={token.symbol}
                      size={18}
                    />
                    <span>{token.symbol}</span>
                  </Link>
                );
              })}
              <Link
                href="/bookmarks"
                className={cx(styles["chip"], watchlistActive && styles["chipOn"])}
                aria-current={watchlistActive ? "page" : undefined}
                prefetch={false}
              >
                <LineIcon className={styles["addIcon"]} size={18}>
                  <circle cx="12" cy="12" r="10" strokeDasharray="3 2.6" />
                  <path d="M12 7.5v9M7.5 12h9" />
                </LineIcon>
                <span>Watchlist</span>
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
            <svg
              className={styles["edgeArrowIcon"]}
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
              <path d={side === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
            </svg>
          </button>
        ))}
      </div>
    </nav>
  );
}
