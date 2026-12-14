"use client";

import type { ProviderId } from "@upb/core/model/offer";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  type EnrichedToken,
  formatCompact,
  formatCompactCount,
  formatUsd,
} from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { eligibleProvidersForToken } from "../../lib/providers/token-eligibility";
import { cx } from "../../lib/ui/cx";
import { TokenMetricCell } from "../home/TokenMetricCell";
import { BuyFlowBar } from "../ui/BuyFlowBar";
import { ProviderLogoStack } from "../ui/ProviderLogoStack";
import { SortTriangles } from "../ui/SortTriangles";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { LayoutToggle, type ViewMode } from "./LayoutToggle";
import styles from "./pages.module.css";
import { StarButton } from "./TokenCard";

export { LayoutToggle, type ViewMode };

type TableSortKey =
  | "price"
  | "change24h"
  | "marketCap"
  | "volume"
  | "buy"
  | "liquidity"
  | "holders";

const SORT_COLS: readonly (readonly [TableSortKey, string, string | undefined])[] = [
  ["price", "Price", undefined],
  ["change24h", "24h%", undefined],
  ["marketCap", "Market cap", undefined],
  ["volume", "Volume 24h", styles["colHideSm"]],
  ["buy", "Buy Flow", styles["colHideMd"]],
  ["liquidity", "Liquidity", styles["colHideMd"]],
  ["holders", "Holders", styles["colHideMd"]],
];

function sortMetricOf(token: EnrichedToken, key: TableSortKey): number | null {
  switch (key) {
    case "price":
      return token.priceUsd;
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
  activeProviders = null,
}: {
  readonly tokens: readonly EnrichedToken[];
  readonly isSaved: (mint: string) => boolean;
  readonly onToggleBookmark: (mint: string) => void;
  readonly activeProviders?: readonly ProviderId[] | null;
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
          {rows.map((token, idx) => {
            const href = tokenPath(token.symbol);
            const eligible = eligibleProvidersForToken(token, activeProviders);
            return (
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
                  <Link href={href} className={styles["tokenCell"]}>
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
                  <TokenMetricCell metric="price" token={token} href={href}>
                    {formatUsd(token.priceUsd)}
                  </TokenMetricCell>
                </td>
                <td className={styles["num"]}>
                  <TokenMetricCell metric="change" token={token} href={href}>
                    <ChangeBadge
                      value={token.change24hPct}
                      variant="arrow"
                      className={styles["tableChange"] ?? ""}
                    />
                  </TokenMetricCell>
                </td>
                <td className={styles["num"]}>
                  <TokenMetricCell metric="mcap" token={token} href={href}>
                    {formatCompact(token.marketCapUsd)}
                  </TokenMetricCell>
                </td>
                <td className={cx(styles["num"], styles["colHideSm"])}>
                  <TokenMetricCell metric="volume" token={token} href={href}>
                    {formatCompact(token.volume24hUsd)}
                  </TokenMetricCell>
                </td>
                <td className={cx(styles["num"], styles["colHideMd"])}>
                  <TokenMetricCell metric="buyFlow" token={token} href={href}>
                    <BuyFlowBar pct={token.buySharePct} />
                  </TokenMetricCell>
                </td>
                <td className={cx(styles["num"], styles["colHideMd"])}>
                  <TokenMetricCell metric="liquidity" token={token} href={href}>
                    {formatCompact(token.liquidityUsd)}
                  </TokenMetricCell>
                </td>
                <td className={cx(styles["num"], styles["colHideMd"])}>
                  <TokenMetricCell metric="holders" token={token} href={href}>
                    {formatCompactCount(token.holders)}
                  </TokenMetricCell>
                </td>
                <td className={cx(styles["num"], styles["sparkCell"], styles["colHideSm"])}>
                  <DotSpark
                    values={token.sparkline24h ?? token.sparkline7d}
                    change={token.change24hPct}
                    size="mini"
                    label={`${token.symbol} 24h trend`}
                  />
                </td>
                <td className={cx(styles["num"], styles["colHideMd"])}>
                  <TokenMetricCell
                    metric="providers"
                    token={token}
                    href={href}
                    activeProviders={activeProviders}
                  >
                    <ProviderLogoStack providers={eligible.ordered} />
                  </TokenMetricCell>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
