"use client";

import { SOL_MINT } from "@upb/core/fees";
import type { ProviderId } from "@upb/core/model/offer";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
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

function compareNullable(a: number | null, b: number | null, asc = false): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return asc ? a - b : b - a;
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
      (a, b) => compareNullable(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol),
    );
  }

  if (sort === "losers") {
    const negative = filtered.filter(
      (t) => t.category !== "stable" && t.change24hPct !== null && t.change24hPct < 0,
    );
    const pool = negative.length > 0 ? negative : filtered;
    return [...pool].sort(
      (a, b) =>
        compareNullable(a.change24hPct, b.change24hPct, true) || a.symbol.localeCompare(b.symbol),
    );
  }

  return [...filtered].sort((a, b) => {
    if (sort === "mcap" && a.mint !== b.mint) {
      if (a.mint === SOL_MINT) return -1;
      if (b.mint === SOL_MINT) return 1;
    }
    if (sort === "name") return a.name.localeCompare(b.name);
    const val = (t: EnrichedToken) =>
      sort === "volume" ? t.volume24hUsd : sort === "price" ? t.priceUsd : t.marketCapUsd;
    return compareNullable(val(a), val(b)) || a.symbol.localeCompare(b.symbol);
  });
}

const DEFAULT_GRID_COLS = 5;
const LIST_PAGE_SIZE = 25;

/** Full-row page size for the active grid column count or list view. */
export function pageSizeForLayout(cols: number, view: ExploreView): number {
  if (view === "list") return LIST_PAGE_SIZE;
  if (cols <= 1) return 18;
  if (cols === 2) return 20;
  return cols * 9;
}

export interface ExploreProps {
  readonly tokens: readonly EnrichedToken[];
  readonly initialView?: ExploreView;
  readonly activeProviders?: readonly ProviderId[] | null;
}

/** Homepage Explore tokens section with category filters, compact icon tools, and full-row paginated grid/list. */
export function Explore({ tokens, initialView = "grid", activeProviders = null }: ExploreProps) {
  const [filter, setFilter] = useState<"all" | TokenCategory>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ExploreSort>("mcap");
  const [columnSort, setColumnSort] = useState<ListColumnSort | null>(null);
  const [view, setView] = useState<ExploreView>(initialView);
  const [cols, setCols] = useState(DEFAULT_GRID_COLS);
  const [pages, setPages] = useState(1);
  const gridRef = useRef<HTMLDivElement>(null);

  const visible = useMemo(() => {
    const base = filterAndSortTokens(tokens, filter, query, sort);
    return columnSort === null ? base : sortTokensByColumn(base, columnSort);
  }, [tokens, filter, query, sort, columnSort]);

  const hasGrid = view === "grid" && visible.length > 0;
  useEffect(() => {
    if (!hasGrid) return;
    const el = gridRef.current;
    if (!el) return;
    const measure = () => {
      const raw = getComputedStyle(el).gridTemplateColumns.trim();
      const count = raw === "" || raw === "none" ? 1 : raw.split(/\s+/).length;
      setCols(Math.max(1, count));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasGrid]);

  const limit = pages * pageSizeForLayout(cols, view);
  const shown = visible.slice(0, limit);
  const hasMore = shown.length < visible.length;

  return (
    <section id="explore" className={styles["section"]} aria-labelledby="explore-heading">
      <div className={styles["head"]}>
        <h2 id="explore-heading" className={styles["heading"]}>
          <Link href="/explore" className={styles["headingLink"]}>
            <span>Explore tokens</span>
            <span className={styles["headingArrow"]} aria-hidden="true">
              ›
            </span>
          </Link>
        </h2>
      </div>

      <div className={styles["bar"]}>
        <CategoryMenu
          options={FILTER_CHIPS}
          value={filter}
          onChange={(next) => {
            setFilter(next);
            setPages(1);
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
                  setPages(1);
                }}
              >
                {chip.label}
              </button>
            );
          })}
        </fieldset>

        <span className={styles["barSep"]} aria-hidden="true" />

        <div className={styles["tools"]}>
          <MarketSearch
            query={query}
            onQuery={(next) => {
              setQuery(next);
              setPages(1);
            }}
          />
          <SortMenu
            sort={sort}
            onSort={(next) => {
              setSort(next);
              setColumnSort(null);
              setPages(1);
            }}
          />
          <fieldset
            className={cx(styles["toggle"], view === "list" && styles["toggleList"])}
            data-active={view}
            aria-label="Token layout"
          >
            <button
              type="button"
              className={cx(styles["toggleBtn"], view === "grid" && styles["toggleActive"])}
              aria-label="Grid view"
              aria-pressed={view === "grid"}
              onClick={() => {
                setView((prev) => (prev === "grid" ? "list" : "grid"));
                setPages(1);
              }}
            >
              <svg
                width="18"
                height="18"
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
              onClick={() => {
                setView((prev) => (prev === "grid" ? "list" : "grid"));
                setPages(1);
              }}
            >
              <svg
                width="18"
                height="18"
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

      <div className={cx(styles["frame"], view === "grid" && styles["frameGrid"])}>
        {shown.length === 0 ? (
          <p className={styles["empty"]}>
            {query.trim() !== ""
              ? "No reviewed token matches your search. Try name, symbol, or mint address."
              : "Nothing here matches. Try another category."}
          </p>
        ) : view === "grid" ? (
          <div ref={gridRef} className={styles["grid"]}>
            {shown.map((token) => (
              <TokenCard key={token.mint} token={token} edgeToEdge />
            ))}
          </div>
        ) : (
          <TokenList
            tokens={shown}
            sort={columnSort}
            activeProviders={activeProviders}
            onSort={(key) => setColumnSort((prev) => nextListSort(prev, key))}
            onResetSort={() => {
              setColumnSort(null);
              setSort("mcap");
            }}
          />
        )}
        {hasMore ? (
          <div className={styles["showMoreRow"]}>
            <button
              type="button"
              className={styles["showMore"]}
              onClick={() => setPages((prev) => prev + 1)}
            >
              Show more markets
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
