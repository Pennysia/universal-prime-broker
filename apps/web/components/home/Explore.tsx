"use client";

import { useMemo, useState } from "react";
import { useBookmarks } from "../../lib/market/bookmarks";
import { type EnrichedToken, TOKEN_CATEGORIES, type TokenCategory } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./Explore.module.css";
import { TokenCard } from "./TokenCard";
import { TokenList } from "./TokenList";

export type ExploreFilter = "all" | TokenCategory | "watchlist";
export type ExploreSort = "mcap" | "volume" | "change24h" | "price" | "name";
export type ExploreView = "grid" | "list";

const FILTER_CHIPS: readonly { id: ExploreFilter; label: string }[] = [
  { id: "all", label: "All" },
  ...TOKEN_CATEGORIES.map((c) => ({ id: c.id as ExploreFilter, label: c.label })),
  { id: "watchlist", label: "Watchlist" },
];

const SORT_OPTIONS: readonly { id: ExploreSort; label: string }[] = [
  { id: "mcap", label: "Market cap" },
  { id: "volume", label: "24h volume" },
  { id: "change24h", label: "24h change" },
  { id: "price", label: "Price" },
  { id: "name", label: "Name" },
];

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

/** Filters tokens by category/watchlist/search query and sorts with missing figures last. */
export function filterAndSortTokens(
  tokens: readonly EnrichedToken[],
  filter: ExploreFilter,
  query: string,
  sort: ExploreSort,
  bookmarkedMints: ReadonlySet<string>,
): EnrichedToken[] {
  const q = query.trim().toLowerCase();
  const filtered = tokens.filter((token) => {
    if (filter === "watchlist") {
      if (!bookmarkedMints.has(token.mint)) return false;
    } else if (filter !== "all" && token.category !== filter) {
      return false;
    }
    if (q === "") return true;
    return (
      token.symbol.toLowerCase().includes(q) ||
      token.name.toLowerCase().includes(q) ||
      token.mint.toLowerCase().includes(q)
    );
  });

  return [...filtered].sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name);
    if (sort === "volume") {
      return (
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd) || a.symbol.localeCompare(b.symbol)
      );
    }
    if (sort === "change24h") {
      return (
        compareNullableDesc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol)
      );
    }
    if (sort === "price") {
      return compareNullableDesc(a.priceUsd, b.priceUsd) || a.symbol.localeCompare(b.symbol);
    }
    return compareNullableDesc(a.marketCapUsd, b.marketCapUsd) || a.symbol.localeCompare(b.symbol);
  });
}

const INITIAL_VISIBLE = 20;
const SHOW_MORE_STEP = 20;

export interface ExploreProps {
  readonly tokens: readonly EnrichedToken[];
  readonly initialView?: ExploreView;
}

/** Interactive Explore section with centered category pills, tools bar, and framed grid/list view. */
export function Explore({ tokens, initialView = "grid" }: ExploreProps) {
  const { ids: bookmarks } = useBookmarks();
  const [filter, setFilter] = useState<ExploreFilter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ExploreSort>("mcap");
  const [view, setView] = useState<ExploreView>(initialView);
  const [limit, setLimit] = useState(INITIAL_VISIBLE);

  const visible = useMemo(
    () => filterAndSortTokens(tokens, filter, query, sort, bookmarks),
    [tokens, filter, query, sort, bookmarks],
  );

  const showAll = query.trim() !== "" || filter !== "all";
  const shown = showAll ? visible : visible.slice(0, limit);
  const hasMore = !showAll && shown.length < visible.length;

  return (
    <section id="explore" className={styles["section"]} aria-labelledby="explore-heading">
      <div className={styles["head"]}>
        <h2 id="explore-heading" className={styles["heading"]}>
          Explore
        </h2>
        <span className={styles["count"]}>
          {visible.length} {visible.length === 1 ? "token" : "tokens"}
        </span>
      </div>

      <div className={styles["bar"]}>
        <fieldset className={styles["chips"]} aria-label="Filter tokens by category">
          {FILTER_CHIPS.map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                className={cx(styles["chip"], active && styles["chipActive"])}
                onClick={() => {
                  setFilter(chip.id);
                  setLimit(INITIAL_VISIBLE);
                }}
              >
                <span>{chip.label}</span>
                {chip.id === "watchlist" && bookmarks.size > 0 ? (
                  <span className={styles["badge"]}>{bookmarks.size}</span>
                ) : null}
              </button>
            );
          })}
        </fieldset>

        <span className={styles["barSep"]} aria-hidden="true" />

        <div className={styles["tools"]}>
          <span className={styles["searchWrap"]}>
            <svg
              className={styles["searchIcon"]}
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="6.5" />
              <path d="M16 16l4 4" />
            </svg>
            <input
              type="search"
              className={styles["search"]}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, symbol or mint"
              aria-label="Search tokens"
              autoComplete="off"
              spellCheck={false}
            />
            {query !== "" ? (
              <button
                type="button"
                className={styles["clearBtn"]}
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            ) : null}
          </span>

          <select
            className={styles["sort"]}
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as ExploreSort);
              setLimit(INITIAL_VISIBLE);
            }}
            aria-label="Sort tokens"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                Sort: {opt.label}
              </option>
            ))}
          </select>

          <fieldset className={styles["toggle"]} aria-label="Token layout">
            <button
              type="button"
              className={cx(styles["toggleBtn"], view === "grid" && styles["toggleActive"])}
              aria-label="Grid view"
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="4" y="4" width="7" height="7" rx="1.5" />
                <rect x="13" y="4" width="7" height="7" rx="1.5" />
                <rect x="4" y="13" width="7" height="7" rx="1.5" />
                <rect x="13" y="13" width="7" height="7" rx="1.5" />
              </svg>
            </button>
            <button
              type="button"
              className={cx(styles["toggleBtn"], view === "list" && styles["toggleActive"])}
              aria-label="List view"
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
          </fieldset>
        </div>
      </div>

      <div className={styles["frame"]}>
        {shown.length === 0 ? (
          <p className={styles["empty"]}>
            {filter === "watchlist"
              ? "Your watchlist is empty. Star any token to pin it here."
              : "No reviewed token matches your search. Try name, symbol, or mint address."}
          </p>
        ) : view === "grid" ? (
          <div className={styles["grid"]}>
            {shown.map((token) => (
              <TokenCard key={token.mint} token={token} />
            ))}
          </div>
        ) : (
          <TokenList tokens={shown} />
        )}
        {hasMore ? (
          <div className={styles["showMoreRow"]}>
            <button
              type="button"
              className={styles["showMore"]}
              onClick={() => setLimit((prev) => prev + SHOW_MORE_STEP)}
            >
              Show more markets
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
