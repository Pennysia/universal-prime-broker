"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { type EnrichedToken, formatUsd } from "../../../lib/market/catalog";
import { tokenPath } from "../../../lib/providers/catalog";
import { cx } from "../../../lib/ui/cx";
import { BookmarkButton } from "../../home/BookmarkButton";
import { TokenCard } from "../../home/TokenCard";
import { TokenLogo } from "../../ui/TokenLogo";
import { ChangeBadge } from "../../visuals/Change";
import { clearRecent, pushRecent, type RecentKind, readRecent } from "./recent";
import styles from "./Search.module.css";
import { SearchKeys } from "./SearchKeys";
import { shortMint } from "./TokenSuggestions";

type SearchFeed = "hot" | "trending";

const FEED_TABS: readonly { readonly feed: SearchFeed; readonly label: string }[] = [
  { feed: "hot", label: "Hot" },
  { feed: "trending", label: "Trending" },
];

const CARDS_PER_FEED = 8;

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function feedCards(tokens: readonly EnrichedToken[], feed: SearchFeed): EnrichedToken[] {
  const copy = [...tokens];
  if (feed === "hot") {
    copy.sort(
      (a, b) =>
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd) ||
        compareNullableDesc(a.marketCapUsd, b.marketCapUsd),
    );
  } else {
    copy.sort((a, b) => {
      const moveA = a.change24hPct === null ? null : Math.abs(a.change24hPct);
      const moveB = b.change24hPct === null ? null : Math.abs(b.change24hPct);
      return (
        compareNullableDesc(moveA, moveB) || compareNullableDesc(a.marketCapUsd, b.marketCapUsd)
      );
    });
  }
  return copy.slice(0, CARDS_PER_FEED);
}

export interface SearchBrowseProps {
  readonly id: string;
  readonly tokens: readonly EnrichedToken[];
  readonly onPick: () => void;
}

/**
 * Focused-and-empty search dropdown: Hot / Trending token card strip with scroll arrows,
 * Recently searched & Recently viewed lists from localStorage, and keyboard hints.
 */
export function SearchBrowse({ id, tokens, onPick }: SearchBrowseProps) {
  const [feed, setFeed] = useState<SearchFeed>("hot");
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [recent, setRecent] = useState<Record<RecentKind, string[]>>({
    searched: [],
    viewed: [],
  });

  useEffect(() => {
    setRecent({ searched: readRecent("searched"), viewed: readRecent("viewed") });
  }, []);

  const byMint = useMemo(
    () => new Map<string, EnrichedToken>(tokens.map((t) => [t.mint, t])),
    [tokens],
  );
  const cards = useMemo(() => feedCards(tokens, feed), [tokens, feed]);

  const scroll = (dir: -1 | 1) => {
    const el = rowRef.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" });
  };

  const onClear = (kind: RecentKind) => {
    clearRecent(kind);
    setRecent((prev) => ({ ...prev, [kind]: [] }));
  };

  return (
    <div id={id} className={cx(styles["pop"], styles["browse"])}>
      <div className={styles["body"]}>
        {cards.length > 0 ? (
          <section className={styles["sec"]} aria-label="Token feeds">
            <div className={styles["secHead"]}>
              <div className={styles["tabs"]}>
                {FEED_TABS.map((tab) => (
                  <button
                    key={tab.feed}
                    type="button"
                    className={cx(styles["tab"], tab.feed === feed && styles["tabOn"])}
                    aria-pressed={tab.feed === feed}
                    onClick={() => {
                      setFeed(tab.feed);
                      rowRef.current?.scrollTo({ left: 0 });
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className={styles["arrows"]}>
                <button
                  type="button"
                  className={styles["arrow"]}
                  aria-label="Scroll left"
                  onClick={() => scroll(-1)}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="m15 18-6-6 6-6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  className={styles["arrow"]}
                  aria-label="Scroll right"
                  onClick={() => scroll(1)}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="m9 18 6-6-6-6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </div>
            </div>

            <div className={styles["cards"]} ref={rowRef}>
              {cards.map((token) => (
                <div key={token.mint} className={styles["cardSlot"]}>
                  <TokenCard token={token} />
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <RecentList
          title="Recently searched"
          empty="No recent searches"
          mints={recent.searched}
          byMint={byMint}
          onClear={() => onClear("searched")}
          onPick={onPick}
        />
        <RecentList
          title="Recently viewed"
          empty="No tokens viewed yet"
          mints={recent.viewed}
          byMint={byMint}
          onClear={() => onClear("viewed")}
          onPick={onPick}
        />
      </div>
      <SearchKeys />
    </div>
  );
}

function RecentList({
  title,
  empty,
  mints,
  byMint,
  onClear,
  onPick,
}: {
  title: string;
  empty: string;
  mints: readonly string[];
  byMint: ReadonlyMap<string, EnrichedToken>;
  onClear: () => void;
  onPick: () => void;
}) {
  const items = mints.flatMap((mint) => {
    const token = byMint.get(mint);
    return token === undefined ? [] : [token];
  });

  return (
    <section className={styles["sec"]} aria-label={title}>
      <div className={styles["secHead"]}>
        <h2 className={styles["secTitle"]}>{title}</h2>
        {items.length > 0 ? (
          <button type="button" className={styles["clearLink"]} onClick={onClear}>
            Clear
          </button>
        ) : null}
      </div>
      {items.length === 0 ? (
        <p className={styles["empty"]}>{empty}</p>
      ) : (
        <ul className={styles["recent"]}>
          {items.map((token) => (
            <li key={token.mint} className={styles["recentRow"]}>
              <BookmarkButton mint={token.mint} symbol={token.symbol} />
              <Link
                href={tokenPath(token.symbol)}
                className={styles["recentLink"]}
                prefetch={false}
                onClick={() => {
                  pushRecent("searched", token.mint);
                  onPick();
                }}
              >
                <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={32} />
                <span className={styles["rowId"]}>
                  <span className={styles["optName"]}>{token.name}</span>
                  <span className={styles["rowSub"]}>
                    {token.symbol} <span className={styles["mono"]}>{shortMint(token.mint)}</span>
                  </span>
                </span>
                <span className={styles["rowPx"]}>
                  <span className={styles["price"]}>{formatUsd(token.priceUsd)}</span>
                  <span className={styles["changeSub"]}>
                    <ChangeBadge value={token.change24hPct} variant="arrow" />
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
