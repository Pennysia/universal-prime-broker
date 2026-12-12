"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { Badge } from "../ui/Badge";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { formatMaxLeverage } from "./health-types";
import {
  type TokenUniverseWire,
  type UniverseTokenWire,
  universeTokenHref,
} from "./intelligence-types";
import styles from "./MarketsHub.module.css";

type UniverseFilter = "all" | "reviewed" | "ecosystem" | "perps";
type UniverseSort = "marketCap" | "volume" | "change24h" | "change7d";

const PAGE_SIZE = 25;

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function sortUniverse(
  tokens: readonly UniverseTokenWire[],
  sortBy: UniverseSort,
): UniverseTokenWire[] {
  return [...tokens].sort((a, b) => {
    switch (sortBy) {
      case "volume":
        return (
          compareNullableDesc(a.volume24hUsd, b.volume24hUsd) || a.symbol.localeCompare(b.symbol)
        );
      case "change24h":
        return (
          compareNullableDesc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol)
        );
      case "change7d":
        return (
          compareNullableDesc(a.change7dPct, b.change7dPct) || a.symbol.localeCompare(b.symbol)
        );
      default:
        return (
          compareNullableDesc(a.marketCapUsd, b.marketCapUsd) || a.symbol.localeCompare(b.symbol)
        );
    }
  });
}

export interface MarketsUniverseTableProps {
  readonly universe: TokenUniverseWire | null;
  readonly loading: boolean;
  readonly previewLimit?: number;
}

/** Searchable, filterable, sortable 200+ Solana ecosystem token table (`#universe`). */
export function MarketsUniverseTable({
  universe,
  loading,
  previewLimit = PAGE_SIZE,
}: MarketsUniverseTableProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<UniverseFilter>("all");
  const [sortBy, setSortBy] = useState<UniverseSort>("marketCap");
  const [visibleCount, setVisibleCount] = useState(previewLimit);

  const allTokens = universe?.tokens ?? [];
  const perpCount = useMemo(() => allTokens.filter((t) => t.hasPerp).length, [allTokens]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = allTokens.filter((token) => {
      if (filter === "reviewed" && token.tier !== "reviewed") return false;
      if (filter === "ecosystem" && token.tier !== "ecosystem") return false;
      if (filter === "perps" && !token.hasPerp) return false;
      if (q !== "") {
        return (
          token.symbol.toLowerCase().includes(q) ||
          token.name.toLowerCase().includes(q) ||
          token.mint.toLowerCase().startsWith(q)
        );
      }
      return true;
    });
    return sortUniverse(matched, sortBy);
  }, [allTokens, filter, query, sortBy]);

  const shown = filtered.slice(0, visibleCount);

  return (
    <section id="universe" className={styles["section"]} aria-labelledby="universe-heading">
      <div className={styles["sectionHead"]}>
        <div className={styles["titleGroup"]}>
          <h2 id="universe-heading">Solana ecosystem universe</h2>
          <span className={styles["countPill"]}>
            {universe !== null
              ? `${universe.totalCount} tokens`
              : loading
                ? "Loading…"
                : "0 tokens"}
          </span>
        </div>
        <span className={styles["sectionHint"]}>
          {universe !== null
            ? `${universe.reviewedCount} reviewed · ${universe.ecosystemCount} ecosystem`
            : "Curated + CoinGecko Solana ecosystem"}
        </span>
      </div>

      <div className={styles["universeBar"]}>
        <div className={styles["filterPills"]} role="tablist" aria-label="Filter Solana universe">
          {(
            [
              ["all", "All", allTokens.length],
              ["reviewed", "Reviewed", universe?.reviewedCount ?? 0],
              ["ecosystem", "Ecosystem", universe?.ecosystemCount ?? 0],
              ["perps", "Perps", perpCount],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={cx(styles["filterPill"], filter === id && styles["filterPillOn"])}
              onClick={() => {
                setFilter(id);
                setVisibleCount(PAGE_SIZE);
              }}
            >
              <span>{label}</span>
              <span className={styles["pillCount"]}>{count}</span>
            </button>
          ))}
        </div>

        <div className={styles["universeControls"]}>
          <input
            type="search"
            className={styles["searchInput"]}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            placeholder="Search symbol, name, or mint…"
            aria-label="Search Solana ecosystem tokens"
          />
          <select
            className={styles["sortSelect"]}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as UniverseSort)}
            aria-label="Sort Solana universe"
          >
            <option value="marketCap">Market cap</option>
            <option value="volume">24h volume</option>
            <option value="change24h">24h change</option>
            <option value="change7d">7D change</option>
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className={styles["emptyBox"]}>
          {loading
            ? "Loading live Solana ecosystem universe…"
            : "No Solana tokens match this filter right now."}
        </p>
      ) : (
        <div className={styles["panel"]}>
          <div className={styles["tableScroll"]}>
            <table className={styles["cleanTable"]}>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Token</th>
                  <th scope="col" className={styles["num"]}>
                    Price
                  </th>
                  <th scope="col" className={styles["num"]}>
                    24h
                  </th>
                  <th scope="col" className={styles["num"]}>
                    7D
                  </th>
                  <th scope="col" className={styles["num"]}>
                    24h Volume
                  </th>
                  <th scope="col" className={styles["num"]}>
                    Market Cap
                  </th>
                  <th scope="col" className={styles["num"]}>
                    7D Trend
                  </th>
                  <th scope="col" className={styles["num"]}>
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((token, idx) => {
                  const href = universeTokenHref(token);
                  const leverageLabel = formatMaxLeverage(token.maxPerpLeverage);
                  return (
                    <tr key={token.mint}>
                      <td className={styles["muted"]}>{idx + 1}</td>
                      <td>
                        <Link href={href} className={styles["tokenCell"]}>
                          <TokenLogo
                            url={token.logoUrl}
                            mint={token.mint}
                            symbol={token.symbol}
                            size={24}
                          />
                          <span className={styles["moverNames"]}>
                            <span className={styles["moverSymRow"]}>
                              <span className={styles["moverSym"]}>{token.symbol}</span>
                              {leverageLabel !== null ? (
                                <span className={styles["leverageNote"]}>{leverageLabel}</span>
                              ) : null}
                              <Badge tone={token.tier === "reviewed" ? "positive" : "neutral"}>
                                {token.tier === "reviewed" ? "Reviewed" : "Ecosystem"}
                              </Badge>
                            </span>
                            <span className={styles["moverName"]}>{token.name}</span>
                          </span>
                        </Link>
                      </td>
                      <td className={cx(styles["num"], styles["moverPrice"])}>
                        {formatUsd(token.priceUsd)}
                      </td>
                      <td className={styles["num"]}>
                        <ChangeBadge value={token.change24hPct} variant="arrow" />
                      </td>
                      <td className={styles["num"]}>
                        <ChangeBadge value={token.change7dPct} variant="arrow" />
                      </td>
                      <td className={styles["num"]}>{formatCompact(token.volume24hUsd)}</td>
                      <td className={styles["num"]}>{formatCompact(token.marketCapUsd)}</td>
                      <td className={cx(styles["num"], styles["sparkCell"])}>
                        <DotSpark
                          values={token.sparkline7d}
                          change={token.change7dPct ?? token.change24hPct}
                          size="mini"
                          label={`${token.symbol} 7d trend`}
                        />
                      </td>
                      <td className={styles["num"]}>
                        <Link href={href} className={styles["tradeLink"]}>
                          Trade →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {filtered.length > shown.length ? (
            <div className={styles["loadMoreRow"]}>
              <span className={styles["sectionHint"]}>
                Showing {shown.length} of {filtered.length}
              </span>
              <button
                type="button"
                className={styles["ghostBtn"]}
                onClick={() =>
                  setVisibleCount((c) => (c <= previewLimit ? filtered.length : c + PAGE_SIZE))
                }
              >
                {shown.length <= previewLimit && query.trim() === "" && filter === "all"
                  ? `Show all ${filtered.length} tokens`
                  : "Show more"}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
