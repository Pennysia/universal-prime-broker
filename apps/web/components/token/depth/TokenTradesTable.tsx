"use client";

/**
 * Recent on-chain pool trades table fetching `/api/v1/tokens/:mint/trades`: renders Buy/Sell
 * side pill, USD volume, execution price, relative age, and Solscan transaction link.
 */

import { useMemo } from "react";
import { formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import { poolUrl, shortAddress, txUrl } from "../../../lib/ui/links";
import { Badge } from "../../ui/Badge";
import { ExternalLink } from "../../ui/ExternalLink";
import { type Column, Table } from "../../ui/Table";
import styles from "./Depth.module.css";
import { formatTimeAgo, type TokenTradeInfo, type TokenTradesResponse } from "./types";
import { useDepthFetch } from "./useDepthFetch";

export interface TokenTradesTableProps {
  readonly mint: string;
  readonly symbol: string;
  readonly initialData?: TokenTradesResponse | null | undefined;
  readonly nowMs?: number | undefined;
  readonly className?: string | undefined;
}

export function TokenTradesTable({
  mint,
  symbol,
  initialData = null,
  nowMs,
  className,
}: TokenTradesTableProps) {
  const url = `/api/v1/tokens/${encodeURIComponent(mint)}/trades`;
  const { status, data, error, reload } = useDepthFetch<TokenTradesResponse>(url, initialData);
  const trades = data?.trades ?? [];
  const referenceNow = nowMs ?? data?.observedAt ?? 0;

  const columns: readonly Column<TokenTradeInfo>[] = useMemo(
    () => [
      {
        id: "side",
        header: "Side",
        cell: (trade) => (
          <Badge tone={trade.side === "buy" ? "positive" : "negative"}>
            {trade.side === "buy" ? "Buy" : "Sell"}
          </Badge>
        ),
      },
      {
        id: "volume",
        header: "Volume",
        numeric: true,
        cell: (trade) => <span className={styles["mono"]}>{formatUsd(trade.volumeUsd)}</span>,
      },
      {
        id: "price",
        header: "Price",
        numeric: true,
        cell: (trade) => <span className={styles["mono"]}>{formatUsd(trade.priceUsd)}</span>,
      },
      {
        id: "time",
        header: "Time",
        numeric: true,
        cell: (trade) => {
          const iso = Number.isFinite(trade.blockTime)
            ? new Date(trade.blockTime).toISOString()
            : undefined;
          return (
            <time dateTime={iso} title={iso} className={styles["monoMuted"]}>
              {referenceNow > 0 ? formatTimeAgo(trade.blockTime, referenceNow) : "—"}
            </time>
          );
        },
      },
      {
        id: "tx",
        header: "Tx",
        numeric: true,
        cell: (trade) => (
          <ExternalLink href={txUrl(trade.txHash)} title={`Inspect ${trade.txHash} on Solscan`}>
            {shortAddress(trade.txHash)} ↗
          </ExternalLink>
        ),
      },
    ],
    [referenceNow],
  );

  const primaryPoolHref = data?.poolAddress ? poolUrl(data.poolAddress) : null;

  return (
    <section
      className={cx(styles["sectionCard"], className)}
      aria-label={`${symbol} recent trades`}
    >
      <div className={styles["sectionHead"]}>
        <h3 className={styles["sectionTitle"]}>Recent trades</h3>
        <span className={styles["sectionSub"]}>
          {data?.poolAddress ? (
            <>
              Pool{" "}
              <ExternalLink href={primaryPoolHref} title={data.poolAddress}>
                {shortAddress(data.poolAddress)}
              </ExternalLink>{" "}
              · GeckoTerminal
            </>
          ) : (
            "GeckoTerminal"
          )}
        </span>
      </div>

      {status === "loading" ? (
        <div className={styles["emptyState"]} role="status">
          Loading recent {symbol} trades…
        </div>
      ) : status === "error" ? (
        <div className={styles["emptyState"]} role="status">
          <span>Recent trades unavailable</span>
          {error ? <span className={styles["emptyReason"]}>{error}</span> : null}
          <button type="button" className={styles["retryBtn"]} onClick={reload}>
            Retry
          </button>
        </div>
      ) : trades.length === 0 ? (
        <div className={styles["emptyState"]} role="status">
          No recent trades reported for {symbol}.
        </div>
      ) : (
        <Table
          label={`${symbol} recent trades`}
          columns={columns}
          rows={trades}
          rowKey={(trade) => `${trade.txHash}-${trade.blockTime}-${trade.side}`}
        />
      )}
    </section>
  );
}
