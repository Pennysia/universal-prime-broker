"use client";

import Link from "next/link";
import type { EnrichedToken } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import type { PerpsAccountWire } from "../account/perps-account-api";
import styles from "./PortfolioAnalytics.module.css";
import { buildPortfolioAnalytics, type ConcentrationGrade } from "./portfolio-analytics";
import type { PortfolioSummary } from "./portfolio-math";

export interface PortfolioAnalyticsProps {
  readonly summary: PortfolioSummary | null;
  readonly perpsAccount: PerpsAccountWire | null;
  readonly savedTokens: readonly EnrichedToken[];
  readonly solChange24hPct: number | null;
}

function formatSignedUsd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  const sign = v >= 0 ? "+" : "-";
  return `${sign}$${Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function gradeClass(g: ConcentrationGrade | null): string {
  if (g === "diversified") return styles["gradeOk"] ?? "";
  if (g === "moderate") return styles["gradeWarn"] ?? "";
  if (g === "concentrated") return styles["gradeDanger"] ?? "";
  return "";
}

/** CoinGecko-powered Portfolio Risk Analytics, SOL Benchmark Alpha, and Live Holding Alerts. */
export function PortfolioAnalytics({
  summary,
  perpsAccount,
  savedTokens,
  solChange24hPct,
}: PortfolioAnalyticsProps) {
  const report = buildPortfolioAnalytics({ summary, perpsAccount, savedTokens, solChange24hPct });
  if (report === null) return null;

  const pnlCls =
    report.estimated24hPnlUsd === null
      ? ""
      : report.estimated24hPnlUsd >= 0
        ? (styles["pos"] ?? "")
        : (styles["neg"] ?? "");
  const alphaCls =
    report.alphaVsSol24hPct === null
      ? ""
      : report.alphaVsSol24hPct >= 0
        ? (styles["pos"] ?? "")
        : (styles["neg"] ?? "");

  return (
    <section className={styles["card"]} aria-labelledby="pf-analytics-heading">
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h2 id="pf-analytics-heading" className={styles["title"]}>
            Portfolio analytics &amp; risk alerts
          </h2>
          {report.concentrationGrade !== null ? (
            <span className={cx(styles["gradeBadge"], gradeClass(report.concentrationGrade))}>
              {report.concentrationGrade}
            </span>
          ) : null}
        </div>
        <Link href="/screener" className={styles["actionLink"]}>
          Screen opportunities →
        </Link>
      </div>

      <dl className={styles["metricsGrid"]}>
        <div className={styles["metric"]}>
          <dt>Est. 24h spot P&amp;L</dt>
          <dd className={cx(styles["metricVal"], pnlCls)}>
            {formatSignedUsd(report.estimated24hPnlUsd)}
          </dd>
          <dd className={styles["metricNote"]}>Derived from CoinGecko 24h moves</dd>
        </div>

        <div className={styles["metric"]}>
          <dt>Alpha vs SOL (24h)</dt>
          <dd className={cx(styles["metricVal"], alphaCls)}>
            {formatSignedPct(report.alphaVsSol24hPct)}
          </dd>
          <dd className={styles["metricNote"]}>
            SOL 24h: {formatSignedPct(report.solBenchmark24hPct)}
          </dd>
        </div>

        <div className={styles["metric"]}>
          <dt>Top 24h contributor</dt>
          <dd className={cx(styles["metricVal"], styles["pos"])}>
            {report.topContributor !== null
              ? `${report.topContributor.symbol} ${formatSignedUsd(report.topContributor.pnl24hUsd)}`
              : "—"}
          </dd>
          <dd className={styles["metricNote"]}>
            {report.topContributor !== null
              ? formatSignedPct(report.topContributor.change24hPct)
              : "No positive 24h mover"}
          </dd>
        </div>

        <div className={styles["metric"]}>
          <dt>Largest 24h drag</dt>
          <dd className={cx(styles["metricVal"], styles["neg"])}>
            {report.worstContributor !== null
              ? `${report.worstContributor.symbol} ${formatSignedUsd(report.worstContributor.pnl24hUsd)}`
              : "—"}
          </dd>
          <dd className={styles["metricNote"]}>
            {report.worstContributor !== null
              ? formatSignedPct(report.worstContributor.change24hPct)
              : "No negative 24h mover"}
          </dd>
        </div>
      </dl>

      <div className={styles["bars"]}>
        <div className={styles["barBlock"]}>
          <div className={styles["barHead"]}>
            <span>Top holding concentration ({report.topHoldingSymbol ?? "—"})</span>
            <strong>
              {report.topHoldingSharePct !== null
                ? `${report.topHoldingSharePct.toFixed(1)}%`
                : "—"}
            </strong>
          </div>
          <svg
            viewBox="0 0 100 7"
            preserveAspectRatio="none"
            className={styles["barSvg"]}
            aria-hidden="true"
          >
            <rect x={0} y={0} width={100} height={7} fill="var(--surface-raised)" />
            {report.topHoldingSharePct !== null && report.topHoldingSharePct > 0 ? (
              <rect
                x={0}
                y={0}
                width={Math.min(100, report.topHoldingSharePct)}
                height={7}
                fill={report.topHoldingSharePct >= 65 ? "var(--warn)" : "var(--primary)"}
              />
            ) : null}
          </svg>
        </div>

        <div className={styles["barBlock"]}>
          <div className={styles["barHead"]}>
            <span>Dry powder (stablecoins)</span>
            <strong>
              {report.stableSharePct !== null ? `${report.stableSharePct.toFixed(1)}%` : "—"}
            </strong>
          </div>
          <svg
            viewBox="0 0 100 7"
            preserveAspectRatio="none"
            className={styles["barSvg"]}
            aria-hidden="true"
          >
            <rect x={0} y={0} width={100} height={7} fill="var(--surface-raised)" />
            {report.stableSharePct !== null && report.stableSharePct > 0 ? (
              <rect
                x={0}
                y={0}
                width={Math.min(100, report.stableSharePct)}
                height={7}
                fill="var(--safe)"
              />
            ) : null}
          </svg>
        </div>

        <div className={styles["barBlock"]}>
          <div className={styles["barHead"]}>
            <span>High-volatility exposure</span>
            <strong>
              {report.highVolSharePct !== null ? `${report.highVolSharePct.toFixed(1)}%` : "—"}
            </strong>
          </div>
          <svg
            viewBox="0 0 100 7"
            preserveAspectRatio="none"
            className={styles["barSvg"]}
            aria-hidden="true"
          >
            <rect x={0} y={0} width={100} height={7} fill="var(--surface-raised)" />
            {report.highVolSharePct !== null && report.highVolSharePct > 0 ? (
              <rect
                x={0}
                y={0}
                width={Math.min(100, report.highVolSharePct)}
                height={7}
                fill={report.highVolSharePct >= 50 ? "var(--negative)" : "var(--warn)"}
              />
            ) : null}
          </svg>
        </div>
      </div>

      {report.alerts.length > 0 ? (
        <div className={styles["alertsBlock"]}>
          <h3 className={styles["alertsHeading"]}>Live portfolio alerts</h3>
          <ul className={styles["alertsList"]}>
            {report.alerts.map((a) => (
              <li
                key={a.code}
                className={cx(
                  styles["alertCard"],
                  a.severity === "danger" && styles["alertDanger"],
                  a.severity === "warn" && styles["alertWarn"],
                  a.severity === "ok" && styles["alertOk"],
                )}
              >
                <span className={styles["alertTitle"]}>{a.title}</span>
                <span className={styles["alertDetail"]}>{a.detail}</span>
                {a.href ? (
                  <Link href={a.href} className={styles["actionLink"]}>
                    Review →
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className={styles["credit"]}>
        Portfolio benchmark &amp; 24h market data provided by CoinGecko.
      </p>
    </section>
  );
}
