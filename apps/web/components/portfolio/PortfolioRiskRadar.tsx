"use client";

import Link from "next/link";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./PortfolioRiskRadar.module.css";
import {
  formatOverhangPct,
  formatShortHedgeBadge,
  type PortfolioHoldingRiskWire,
  type PortfolioRiskResponseWire,
  perpShortHedgeHref,
} from "./portfolio-risk-api";

export interface PortfolioRiskRadarProps {
  readonly risk: PortfolioRiskResponseWire | null;
  readonly loading?: boolean;
}

function severityPillClass(severity: PortfolioHoldingRiskWire["severity"]): string {
  if (severity === "high") return styles["pillHigh"] ?? "";
  if (severity === "medium") return styles["pillMed"] ?? "";
  if (severity === "low") return styles["pillLow"] ?? "";
  return styles["pillMuted"] ?? "";
}

function severityLabel(severity: PortfolioHoldingRiskWire["severity"]): string {
  if (severity === "high") return "High risk";
  if (severity === "medium") return "Caution";
  if (severity === "low") return "Low risk";
  return "Unverified";
}

/** Clean holdings safety, supply overhang, and perp-hedge summary strip for `/profile`. */
export function PortfolioRiskRadar({ risk, loading = false }: PortfolioRiskRadarProps) {
  if (risk === null) {
    if (!loading) return null;
    return (
      <section className={styles["card"]} aria-label="Holdings safety">
        <p className={styles["loadingNote"]}>Checking holdings safety &amp; supply overhang…</p>
      </section>
    );
  }

  if (risk.holdings.length === 0) return null;

  const { summary } = risk;
  const warningCount = risk.holdings.filter(
    (h) => h.severity === "high" || h.severity === "medium",
  ).length;
  const spotlight = [...risk.holdings]
    .sort((a, b) => {
      const rank = { high: 3, medium: 2, low: 1, unknown: 0 };
      const diff = rank[b.severity] - rank[a.severity];
      if (diff !== 0) return diff;
      return (b.nonCirculatingOverhangPct ?? -1) - (a.nonCirculatingOverhangPct ?? -1);
    })
    .slice(0, 5);

  return (
    <section className={styles["card"]} aria-label="Holdings safety">
      <div className={styles["head"]}>
        <div className={styles["headLeft"]}>
          <h3 className={styles["title"]}>Holdings safety</h3>
          <span className={styles["sub"]}>
            {summary.auditedCount} audited ·{" "}
            {warningCount === 0
              ? "No risk flags"
              : `${warningCount} ${warningCount === 1 ? "warning" : "warnings"}`}
          </span>
        </div>
      </div>

      <ul className={styles["radarList"]}>
        {spotlight.map((row) => {
          const hasRegulatedAuthority =
            row.regulatedIssuer === true &&
            (row.mintAuthority === "yes" || row.freezeAuthority === "yes");
          return (
            <li key={row.mint} className={styles["radarRow"]}>
              <div className={styles["radarMain"]}>
                <div className={styles["radarTokenLine"]}>
                  <Link href={tokenPath(row.symbol)} className={styles["symLink"]}>
                    {row.symbol}
                  </Link>
                  <span className={cx(styles["sevPill"], severityPillClass(row.severity))}>
                    {severityLabel(row.severity)}
                  </span>
                  {row.nonCirculatingOverhangPct !== null ? (
                    <span className={styles["metaText"]}>
                      Overhang {formatOverhangPct(row.nonCirculatingOverhangPct)}
                    </span>
                  ) : null}
                  {row.gtScore !== null ? (
                    <span className={styles["metaText"]}>GT {Math.round(row.gtScore)}</span>
                  ) : null}
                </div>

                <div className={styles["flagRow"]}>
                  {row.topNonCirculatingWallet !== null ? (
                    <span className={styles["flagChip"]}>
                      Top locked: {row.topNonCirculatingWallet.label}
                      {row.topNonCirculatingWallet.pctOfTotal !== null
                        ? ` (${row.topNonCirculatingWallet.pctOfTotal.toFixed(1)}%)`
                        : ""}
                    </span>
                  ) : null}
                  {row.flags.length > 0 ? (
                    row.flags.map((flag) => (
                      <span
                        key={flag}
                        className={cx(
                          styles["flagChip"],
                          row.severity === "high" ? styles["flagDanger"] : styles["flagWarn"],
                        )}
                      >
                        {flag}
                      </span>
                    ))
                  ) : hasRegulatedAuthority ? (
                    <span className={styles["safeText"]}>
                      Verified regulated issuer · mint &amp; freeze managed by issuer
                    </span>
                  ) : row.nonCirculatingOverhangPct === null && row.mintAuthority === null ? (
                    <span className={styles["metaText"]}>
                      Supply breakdown &amp; authority audit unavailable
                    </span>
                  ) : (
                    <span className={styles["safeText"]}>No active authority or rug flags</span>
                  )}
                </div>
              </div>

              {row.perpHedge !== null ? (
                <div className={styles["radarRight"]}>
                  <span className={styles["hedgeMeta"]}>
                    {formatShortHedgeBadge(row.perpHedge)}
                  </span>
                  <Link href={perpShortHedgeHref(row.symbol)} className={styles["hedgeBtn"]}>
                    Hedge on Perps →
                  </Link>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
