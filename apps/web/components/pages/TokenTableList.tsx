"use client";

import { DASH } from "@upb/core/format";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  type EnrichedToken,
  formatCompact,
  formatCompactCount,
  formatUsd,
} from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { SortTriangles } from "../ui/SortTriangles";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import styles from "./pages.module.css";
import { StarButton } from "./TokenCard";

export type ViewMode = "grid" | "list";
type TableSortKey = "change24h" | "marketCap" | "volume" | "buy" | "liquidity" | "holders";

const SORT_COLS: readonly (readonly [TableSortKey, string, string | undefined])[] = [
  ["change24h", "24h%", undefined],
  ["marketCap", "Market cap", undefined],
  ["volume", "Volume 24h", styles["colHideSm"]],
  ["buy", "Buy", styles["colHideMd"]],
  ["liquidity", "Liquidity", styles["colHideMd"]],
  ["holders", "Holders", styles["colHideMd"]],
];

/** Segmented Grid / List switcher matching homepage Explore. */
export function LayoutToggle({
  value,
  onChange,
}: {
  readonly value: ViewMode;
  readonly onChange: (next: ViewMode) => void;
}) {
  return (
    <fieldset className={styles["segmented"]} aria-label="Layout">
      <button
        type="button"
        className={cx(styles["segBtn"], value === "grid" && styles["segBtnActive"])}
        aria-pressed={value === "grid"}
        aria-label="Card grid"
        onClick={() => onChange("grid")}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="2" y="2" width="5" height="5" rx="1" />
          <rect x="9" y="2" width="5" height="5" rx="1" />
          <rect x="2" y="9" width="5" height="5" rx="1" />
          <rect x="9" y="9" width="5" height="5" rx="1" />
        </svg>
      </button>
      <button
        type="button"
        className={cx(styles["segBtn"], value === "list" && styles["segBtnActive"])}
        aria-pressed={value === "list"}
        aria-label="Table list"
        onClick={() => onChange("list")}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
        </svg>
      </button>
    </fieldset>
  );
}

function sortMetricOf(token: EnrichedToken, key: TableSortKey): number | null {
  switch (key) {
    case "change24h":
      return token.change24hPct;
    case "marketCap":
      return token.marketCapUsd;
    case "volume":
      return token.volume24hUsd;
    case "buy":
      return token.buySharePct;
    case "liquidity":
      return token.liquidityUsd;
    case "holders":
      return token.holders;
  }
}

function buyShareTone(pct: number | null): string | undefined {
  if (pct === null || !Number.isFinite(pct)) return styles["buyEmpty"];
  return pct >= 55 ? styles["buyUp"] : pct >= 45 ? styles["buyMid"] : styles["buyDown"];
}

const formatBuyShare = (pct: number | null): string =>
  pct === null || !Number.isFinite(pct) ? DASH : `${Math.round(pct)}%`;

function SortHead({
  label,
  col,
  activeKey,
  dir,
  onSort,
  className,
}: {
  readonly label: string;
  readonly col: TableSortKey;
  readonly activeKey: TableSortKey | null;
  readonly dir: "desc" | "asc";
  readonly onSort: (key: TableSortKey) => void;
  readonly className?: string | undefined;
}) {
  const active = activeKey === col;
  return (
    <th
      scope="col"
      className={cx(styles["num"], className)}
      aria-sort={active ? (dir === "desc" ? "descending" : "ascending") : "none"}
    >
      <button
        type="button"
        className={cx(styles["sortHeadBtn"], active && styles["sortHeadBtnActive"])}
        onClick={() => onSort(col)}
      >
        <span>{label}</span>
        <SortTriangles dir={active ? dir : null} />
      </button>
    </th>
  );
}

/** 12-column hairline token list table matching homepage Explore (Category & Watchlist pages). */
export function TokenTableList({
  tokens,
  isSaved,
  onToggleBookmark,
}: {
  readonly tokens: readonly EnrichedToken[];
  readonly isSaved: (mint: string) => boolean;
  readonly onToggleBookmark: (mint: string) => void;
  readonly show7d?: boolean;
}) {
  const [sortKey, setSortKey] = useState<TableSortKey | null>(null);
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");

  const handleSort = (next: TableSortKey) => {
    if (sortKey !== next) {
      setSortKey(next);
      setSortDir("desc");
    } else if (sortDir === "desc") {
      setSortDir("asc");
    } else {
      setSortKey(null);
    }
  };

  const rows = useMemo(() => {
    if (sortKey === null) return tokens;
    const mult = sortDir === "desc" ? -1 : 1;
    return [...tokens].sort((a, b) => {
      const av = sortMetricOf(a, sortKey);
      const bv = sortMetricOf(b, sortKey);
      if (av === null && bv === null) return a.symbol.localeCompare(b.symbol);
      if (av === null) return 1;
      if (bv === null) return -1;
      return av === bv ? a.symbol.localeCompare(b.symbol) : (av - bv) * mult;
    });
  }, [tokens, sortKey, sortDir]);

  return (
    <div className={styles["tableWrap"]}>
      <table className={styles["table"]}>
        <thead>
          <tr>
            <th scope="col" className={styles["colWatch"]}>
              <span className={styles["srOnly"]}>Watchlist</span>
            </th>
            <th scope="col" className={styles["colRank"]}>
              <button
                type="button"
                className={cx(
                  styles["sortHeadBtn"],
                  sortKey === null && styles["sortHeadBtnActive"],
                )}
                aria-label="Reset sort to default order"
                title="Reset to default order"
                onClick={() => setSortKey(null)}
              >
                <span>#</span>
                <SortTriangles dir={sortKey === null ? "asc" : null} />
              </button>
            </th>
            <th scope="col">Token</th>
            <th scope="col" className={styles["num"]}>
              Price
            </th>
            {SORT_COLS.map(([col, label, cls]) => (
              <SortHead
                key={col}
                label={label}
                col={col}
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
                className={cls}
              />
            ))}
            <th scope="col" className={cx(styles["num"], styles["colHideSm"])}>
              Chart
            </th>
            <th scope="col" className={cx(styles["num"], styles["colHideMd"])}>
              Providers
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((token, idx) => (
            <tr key={token.mint}>
              <td className={styles["colWatch"]}>
                <StarButton
                  symbol={token.symbol}
                  saved={isSaved(token.mint)}
                  onToggle={() => onToggleBookmark(token.mint)}
                />
              </td>
              <td className={styles["colRank"]}>{idx + 1}</td>
              <td>
                <Link href={tokenPath(token.symbol)} className={styles["tokenCell"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={32}
                  />
                  <span className={styles["tokenCellText"]}>
                    <span className={styles["tokenName"]}>{token.symbol}</span>
                    <span className={styles["tokenSub"]}>{token.name}</span>
                  </span>
                </Link>
              </td>
              <td className={cx(styles["num"], styles["priceCell"])}>
                {formatUsd(token.priceUsd)}
              </td>
              <td className={styles["num"]}>
                <ChangeBadge
                  value={token.change24hPct}
                  variant="arrow"
                  className={styles["tableChange"] ?? ""}
                />
              </td>
              <td className={styles["num"]}>{formatCompact(token.marketCapUsd)}</td>
              <td className={cx(styles["num"], styles["colHideSm"])}>
                {formatCompact(token.volume24hUsd)}
              </td>
              <td
                className={cx(styles["num"], styles["colHideMd"], buyShareTone(token.buySharePct))}
              >
                {formatBuyShare(token.buySharePct)}
              </td>
              <td className={cx(styles["num"], styles["colHideMd"])}>
                {formatCompact(token.liquidityUsd)}
              </td>
              <td className={cx(styles["num"], styles["colHideMd"])}>
                {formatCompactCount(token.holders)}
              </td>
              <td className={cx(styles["num"], styles["sparkCell"], styles["colHideSm"])}>
                <DotSpark
                  values={token.sparkline24h ?? token.sparkline7d}
                  change={token.change24hPct}
                  size="mini"
                  label={`${token.symbol} 24h trend`}
                />
              </td>
              <td className={cx(styles["num"], styles["colHideMd"], styles["buyEmpty"])}>{DASH}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
