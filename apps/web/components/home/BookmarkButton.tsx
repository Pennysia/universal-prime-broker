"use client";

import { useBookmarks } from "../../lib/market/bookmarks";
import { cx } from "../../lib/ui/cx";
import styles from "./BookmarkButton.module.css";

export interface BookmarkButtonProps {
  readonly mint: string;
  readonly symbol: string;
  readonly className?: string | undefined;
}

/** Watchlist star button that sits beside (never inside) a token link. */
export function BookmarkButton({ mint, symbol, className }: BookmarkButtonProps) {
  const { has, toggle } = useBookmarks();
  const saved = has(mint);

  return (
    <button
      type="button"
      className={cx(styles["btn"], saved && styles["active"], className)}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}
      onClick={() => toggle(mint)}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill={saved ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3.5l2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3.5z" />
      </svg>
    </button>
  );
}
