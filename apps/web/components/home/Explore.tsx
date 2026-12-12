"use client";

import { useMemo, useState } from "react";
import { type EnrichedToken, TOKEN_CATEGORIES, type TokenCategory } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./Explore.module.css";
import { CategoryMenu, type ExploreSort, MarketSearch, SortMenu } from "./MarketTools";
import { TokenCard } from "./TokenCard";
import { type ListColumnSort, nextListSort, sortTokensByColumn, TokenList } from "./TokenList";

export type { ExploreSort };
export type ExploreFilter = "all" | TokenCategory | "watchlist";
export type ExploreView = "grid" | "list";

const FILTER_CHIPS: readonly { readonly id: "all" | TokenCategory; readonly label: string }[] = [
  { id: "all", label: "All" },
  ...TOKEN_CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
];

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function compareNullableAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/** Filters tokens by category/search query and sorts with missing figures last. */
export function filterAndSortTokens(
  tokens: readonly EnrichedToken[],
  filter: ExploreFilter,
  query: string,
  sort: ExploreSort,
  bookmarkedMints: ReadonlySet<string> = new Set(),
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

  if (sort === "gainers") {
    const positive = filtered.filter(
      (t) => t.category !== "stable" && t.change24hPct !== null && t.change24hPct > 0,
    );
    const pool = positive.length > 0 ? positive : filtered;
    return [...pool].sort(
      (a, b) =>
        compareNullableDesc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol),
    );
  }

  if (sort === "losers") {
    const negative = filtered.filter(
      (t) => t.category !== "stable" && t.change24hPct !== null && t.change24hPct < 0,
    );
    const pool = negative.length > 0 ? negative : filtered;
    return [...pool].sort(
      (a, b) =>
        compareNullableAsc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol),
    );
  }

  return [...filtered].sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name);
    if (sort === "volume") {
      return (
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd) || a.symbol.localeCompare(b.symbol)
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

/** Homepage Markets section with centered heading, 9 category pills, compact icon tools, and framed grid/list. */
export function Explore({ tokens, initialView = "grid" }: ExploreProps) {
  const [filter, setFilter] = useState<"all" | TokenCategory>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ExploreSort>("mcap");
  const [columnSort, setColumnSort] = useState<ListColumnSort | null>(null);
  const [view, setView] = useState<ExploreView>(initialView);
  const [limit, setLimit] = useState(INITIAL_VISIBLE);

  const visible = useMemo(() => {
    const base = filterAndSortTokens(tokens, filter, query, sort);
    return columnSort === null ? base : sortTokensByColumn(base, columnSort);
  }, [tokens, filter, query, sort, columnSort]);

  const showAll = query.trim() !== "" || filter !== "all";
  const shown = showAll ? visible : visible.slice(0, limit);
  const hasMore = !showAll && shown.length < visible.length;

  return (
    <section id="explore" className={styles["section"]} aria-labelledby="explore-heading">
      <div className={styles["head"]}>
        <h2 id="explore-heading" className={styles["heading"]}>
          All Markets
        </h2>
      </div>

      <div className={styles["bar"]}>
        <CategoryMenu
          options={FILTER_CHIPS}
          value={filter}
          onChange={(next) => {
            setFilter(next);
            setLimit(INITIAL_VISIBLE);
          }}
        />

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
                {chip.label}
              </button>
            );
          })}
        </fieldset>

        <span className={styles["barSep"]} aria-hidden="true" />

        <div className={styles["tools"]}>
          <MarketSearch query={query} onQuery={setQuery} />
          <SortMenu
            sort={sort}
            onSort={(next) => {
              setSort(next);
              setColumnSort(null);
              setLimit(INITIAL_VISIBLE);
            }}
          />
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
            {query.trim() !== ""
              ? "No reviewed token matches your search. Try name, symbol, or mint address."
              : "Nothing here matches. Try another category."}
          </p>
        ) : view === "grid" ? (
          <div className={styles["grid"]}>
            {shown.map((token) => (
              <TokenCard key={token.mint} token={token} edgeToEdge />
            ))}
          </div>
        ) : (
          <TokenList
            tokens={shown}
            sort={columnSort}
            onSort={(key) => setColumnSort((prev) => nextListSort(prev, key))}
          />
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
