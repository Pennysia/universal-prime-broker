"use client";

/**
 * Liquidity pools table fetching `/api/v1/tokens/:mint/pools`: renders DEX name, pair,
 * price, liquidity reserve USD, 24h volume, 24h change, and GeckoTerminal pool link.
 */

import { DASH } from "@upb/core/format";
import { formatCompact, formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import { poolUrl, shortAddress } from "../../../lib/ui/links";
import { ExternalLink } from "../../ui/ExternalLink";
import { type Column, Table } from "../../ui/Table";
import { ChangeBadge } from "../../visuals/Change";
import styles from "./Depth.module.css";
import { formatDexName, type TokenPoolInfo, type TokenPoolsResponse } from "./types";
import { useDepthFetch } from "./useDepthFetch";

export interface TokenPoolsTableProps {
  readonly mint: string;
  readonly symbol: string;
  readonly initialData?: TokenPoolsResponse | null;
  readonly className?: string;
}

const COLUMNS: readonly Column<TokenPoolInfo>[] = [
  {
    id: "dex",
    header: "DEX",
    cell: (pool) => (
      <div className={styles["dexCell"]}>
        <span className={styles["dexName"]}>{formatDexName(pool.dex)}</span>
        <span className={styles["monoMuted"]}>{shortAddress(pool.address)}</span>
      </div>
    ),
  },
  {
    id: "pair",
    header: "Pair",
    cell: (pool) => (
      <span className={styles["pairLabel"]}>
        {pool.baseSymbol && pool.quoteSymbol ? `${pool.baseSymbol} / ${pool.quoteSymbol}` : DASH}
      </span>
    ),
  },
  {
    id: "price",
    header: "Price",
    numeric: true,
    cell: (pool) => <span className={styles["mono"]}>{formatUsd(pool.priceUsd)}</span>,
  },
  {
    id: "liquidity",
    header: "Liquidity",
    numeric: true,
    cell: (pool) => <span className={styles["mono"]}>{formatCompact(pool.reserveUsd)}</span>,
  },
  {
    id: "volume24h",
    header: "24h Volume",
    numeric: true,
    cell: (pool) => <span className={styles["mono"]}>{formatCompact(pool.volume24hUsd)}</span>,
  },
  {
    id: "change24h",
    header: "24h",
    numeric: true,
    cell: (pool) => <ChangeBadge value={pool.priceChange24hPct} variant="arrow" />,
  },
  {
    id: "link",
    header: "Pool",
    numeric: true,
    cell: (pool) => (
      <ExternalLink href={poolUrl(pool.address)} title={`Open ${pool.address} on GeckoTerminal`}>
        GeckoTerminal ↗
      </ExternalLink>
    ),
  },
];

export function TokenPoolsTable({
  mint,
  symbol,
  initialData = null,
  className,
}: TokenPoolsTableProps) {
  const url = `/api/v1/tokens/${encodeURIComponent(mint)}/pools`;
  const { status, data, error, reload } = useDepthFetch<TokenPoolsResponse>(url, initialData);
  const pools = data?.pools ?? [];

  return (
    <section
      className={cx(styles["sectionCard"], className)}
      aria-label={`${symbol} liquidity pools`}
    >
      <div className={styles["sectionHead"]}>
        <h3 className={styles["sectionTitle"]}>Liquidity pools</h3>
        <span className={styles["sectionSub"]}>
          {status === "ready" ? `${pools.length} pools · GeckoTerminal` : "GeckoTerminal"}
        </span>
      </div>

      {status === "loading" ? (
        <div className={styles["emptyState"]} role="status">
          Loading {symbol} liquidity pools…
        </div>
      ) : status === "error" ? (
        <div className={styles["emptyState"]} role="status">
          <span>Liquidity pools unavailable</span>
          {error ? <span className={styles["emptyReason"]}>{error}</span> : null}
          <button type="button" className={styles["retryBtn"]} onClick={reload}>
            Retry
          </button>
        </div>
      ) : pools.length === 0 ? (
        <div className={styles["emptyState"]} role="status">
          No active liquidity pools reported for {symbol}.
        </div>
      ) : (
        <Table
          label={`${symbol} liquidity pools`}
          columns={COLUMNS}
          rows={pools}
          rowKey={(pool) => pool.address}
        />
      )}
    </section>
  );
}
