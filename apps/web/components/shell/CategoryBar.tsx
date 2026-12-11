"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./CategoryBar.module.css";
import { isCurrent } from "./NavLinks";

const FEED_TABS = [
  { href: "/", label: "Store" },
  { href: "/swap", label: "Swap" },
  { href: "/perps", label: "Perps" },
  { href: "/new-tokens", label: "New Tokens" },
  { href: "/report", label: "Fill Report" },
  { href: "/compare", label: "Compare" },
  { href: "/providers", label: "Providers" },
] as const;

const CATEGORY_TABS = [
  { href: "/category/trending", label: "Trending" },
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

/**
 * Second header row: feeds & app sections, token categories, and quick token chips plus Watchlist —
 * sitting flush on the header's bottom hairline.
 */
export function CategoryBar({ pathname: pathnameProp }: { pathname?: string | null }) {
  const hookPath = usePathname();
  const pathname = pathnameProp === undefined ? hookPath : pathnameProp;
  const watchlistActive = isCurrent("/bookmarks", pathname);

  return (
    <nav className={styles["bar"]} aria-label="Sections and tokens">
      <div className={styles["scroll"]}>
        <div className={styles["group"]}>
          <div className={styles["row"]}>
            {FEED_TABS.map((tab) => {
              const active = isCurrent(tab.href, pathname);
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={cx(styles["tab"], active && styles["tabOn"])}
                  aria-current={active ? "page" : undefined}
                >
                  {tab.label}
                </Link>
              );
            })}
          </div>
        </div>

        <div className={styles["group"]}>
          <div className={styles["row"]}>
            {CATEGORY_TABS.map((tab) => {
              const active = isCurrent(tab.href, pathname);
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={cx(styles["tab"], active && styles["tabOn"])}
                  aria-current={active ? "page" : undefined}
                >
                  {tab.label}
                </Link>
              );
            })}
          </div>
        </div>

        <div className={styles["group"]}>
          <div className={styles["chips"]}>
            {QUICK_TOKENS.map((token) => {
              const href = tokenPath(token.symbol);
              const active = pathname === href;
              return (
                <Link
                  key={token.mint}
                  href={href}
                  className={cx(styles["chip"], active && styles["chipOn"])}
                  aria-current={active ? "page" : undefined}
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
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 4h12a1 1 0 0 1 1 1v16l-7-4-7 4V5a1 1 0 0 1 1-1z" />
              </svg>
              <span>Watchlist</span>
            </Link>
          </div>
        </div>
      </div>
    </nav>
  );
}
