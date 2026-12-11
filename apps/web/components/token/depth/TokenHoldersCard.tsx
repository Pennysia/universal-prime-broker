"use client";

/**
 * Top token holders concentration card fetching `/api/v1/tokens/:mint/holders`: renders a
 * pure-SVG horizontal stacked concentration bar for the top 10 accounts plus an accessible
 * holders table with exact bigint balances and Solscan account links.
 */

import { useId, useMemo } from "react";
import { cx } from "../../../lib/ui/cx";
import { accountUrl, shortAddress } from "../../../lib/ui/links";
import { ExternalLink } from "../../ui/ExternalLink";
import { type Column, Table } from "../../ui/Table";
import styles from "./Depth.module.css";
import {
  formatRawBalance,
  formatSharePct,
  type TokenHolderInfo,
  type TokenHoldersResponse,
} from "./types";
import { useDepthFetch } from "./useDepthFetch";

const BAR_W = 600;
const BAR_H = 14;
const SEGMENT_FILLS = [
  "var(--chart-s1)",
  "var(--chart-s2)",
  "var(--chart-s3)",
  "var(--chart-s4)",
  "var(--chart-s5)",
] as const;

interface IndexedHolder extends TokenHolderInfo {
  readonly rank: number;
}

interface BarSegment {
  readonly key: string;
  readonly x: number;
  readonly width: number;
  readonly fill: string;
  readonly label: string;
}

function buildConcentrationSegments(holders: readonly TokenHolderInfo[]): readonly BarSegment[] {
  const segments: BarSegment[] = [];
  let cursor = 0;
  for (let i = 0; i < holders.length; i += 1) {
    const holder = holders[i];
    if (!holder || !Number.isFinite(holder.pct) || holder.pct <= 0) continue;
    const rawW = (holder.pct / 100) * BAR_W;
    const width = Math.min(BAR_W - cursor, Math.max(0, rawW));
    if (width <= 0) break;
    segments.push({
      key: holder.address,
      x: Math.round(cursor * 10) / 10,
      width: Math.round(width * 10) / 10,
      fill: SEGMENT_FILLS[i % SEGMENT_FILLS.length] ?? "var(--chart-s1)",
      label: `#${i + 1} ${shortAddress(holder.address)} (${formatSharePct(holder.pct)})`,
    });
    cursor += width;
    if (cursor >= BAR_W) break;
  }
  if (cursor < BAR_W) {
    segments.push({
      key: "__remainder",
      x: Math.round(cursor * 10) / 10,
      width: Math.round((BAR_W - cursor) * 10) / 10,
      fill: "var(--surface-raised)",
      label: "Remaining holders",
    });
  }
  return segments;
}

export interface TokenHoldersCardProps {
  readonly mint: string;
  readonly symbol: string;
  readonly initialData?: TokenHoldersResponse | null;
  readonly className?: string;
}

export function TokenHoldersCard({
  mint,
  symbol,
  initialData = null,
  className,
}: TokenHoldersCardProps) {
  const clipId = useId();
  const url = `/api/v1/tokens/${encodeURIComponent(mint)}/holders`;
  const { status, data, error, reload } = useDepthFetch<TokenHoldersResponse>(url, initialData);

  const holders = data?.holders ?? [];
  const decimals = data?.decimals ?? 0;
  const rows: readonly IndexedHolder[] = useMemo(
    () => holders.map((h, i) => ({ ...h, rank: i + 1 })),
    [holders],
  );
  const segments = useMemo(() => buildConcentrationSegments(holders), [holders]);

  const columns: readonly Column<IndexedHolder>[] = useMemo(
    () => [
      {
        id: "rank",
        header: "#",
        cell: (row) => <span className={styles["rankCell"]}>{row.rank}</span>,
      },
      {
        id: "address",
        header: "Account",
        cell: (row) => (
          <ExternalLink href={accountUrl(row.address)} title={`View ${row.address} on Solscan`}>
            <span className={styles["mono"]}>{shortAddress(row.address)} ↗</span>
          </ExternalLink>
        ),
      },
      {
        id: "balance",
        header: "Balance",
        numeric: true,
        cell: (row) => (
          <span className={styles["mono"]}>
            {formatRawBalance(row.amountRaw, decimals)} {symbol}
          </span>
        ),
      },
      {
        id: "share",
        header: "Share",
        numeric: true,
        cell: (row) => <span className={styles["mono"]}>{formatSharePct(row.pct)}</span>,
      },
    ],
    [decimals, symbol],
  );

  const top10Pct = data !== null && Number.isFinite(data.top10Pct) ? data.top10Pct : null;
  const restPct = top10Pct !== null ? Math.max(0, 100 - top10Pct) : null;

  return (
    <section
      className={cx(styles["sectionCard"], className)}
      aria-label={`${symbol} top holders concentration`}
    >
      <div className={styles["sectionHead"]}>
        <h3 className={styles["sectionTitle"]}>Top holders</h3>
        <span className={styles["sectionSub"]}>Solana RPC · Largest accounts</span>
      </div>

      {status === "loading" ? (
        <div className={styles["emptyState"]} role="status">
          Loading {symbol} holder distribution…
        </div>
      ) : status === "error" ? (
        <div className={styles["emptyState"]} role="status">
          <span>Holder data unavailable</span>
          {error ? <span className={styles["emptyReason"]}>{error}</span> : null}
          <button type="button" className={styles["retryBtn"]} onClick={reload}>
            Retry
          </button>
        </div>
      ) : data === null || holders.length === 0 ? (
        <div className={styles["emptyState"]} role="status">
          No holder distribution reported for {symbol}.
        </div>
      ) : (
        <>
          <dl className={styles["holdersMetrics"]} aria-label="Holder concentration summary">
            <div className={styles["metricItem"]}>
              <dt className={styles["metricLabel"]}>Top {holders.length} share</dt>
              <dd className={styles["metricValue"]}>{formatSharePct(top10Pct)}</dd>
            </div>
            <div className={styles["metricItem"]}>
              <dt className={styles["metricLabel"]}>Other holders</dt>
              <dd className={styles["metricValue"]}>{formatSharePct(restPct)}</dd>
            </div>
            <div className={styles["metricItem"]}>
              <dt className={styles["metricLabel"]}>Total supply</dt>
              <dd className={styles["metricValue"]}>
                {formatRawBalance(data.supplyRaw, decimals)} {symbol}
              </dd>
            </div>
          </dl>

          <div className={styles["barWrap"]}>
            <svg
              className={styles["concentrationSvg"]}
              viewBox={`0 0 ${BAR_W} ${BAR_H}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={`Top ${holders.length} holders control ${formatSharePct(top10Pct)} of ${symbol} supply`}
            >
              <defs>
                <clipPath id={clipId}>
                  <rect x={0} y={0} width={BAR_W} height={BAR_H} rx={7} ry={7} />
                </clipPath>
              </defs>
              <g clipPath={`url(#${clipId})`}>
                {segments.map((seg) => (
                  <rect
                    key={seg.key}
                    x={seg.x}
                    y={0}
                    width={seg.width}
                    height={BAR_H}
                    fill={seg.fill}
                  >
                    <title>{seg.label}</title>
                  </rect>
                ))}
              </g>
            </svg>
            <div className={styles["barLegend"]}>
              <span>
                Top {holders.length}: {formatSharePct(top10Pct)}
              </span>
              <span>Remaining: {formatSharePct(restPct)}</span>
            </div>
          </div>

          <Table
            label={`${symbol} top token holders`}
            columns={columns}
            rows={rows}
            rowKey={(row) => row.address}
          />
        </>
      )}
    </section>
  );
}
