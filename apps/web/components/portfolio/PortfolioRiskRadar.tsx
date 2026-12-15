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

/** Supply Overhang, Authority Risk & 1-Click Perp Hedge Radar strip for `/portfolio`. */
export function PortfolioRiskRadar({ risk, loading = false }: PortfolioRiskRadarProps) {
  if (risk === null) {
    if (!loading) return null;
    return (
      <section className={styles["card"]} aria-label="Portfolio overhang and risk radar">
        <p className={styles["loadingNote"]}>
          Auditing supply overhang, authorities &amp; perp hedges…
        </p>
      </section>
    );
  }

  if (risk.holdings.length === 0) return null;

  const { summary } = risk;
  const spotlight = [...risk.holdings]
    .sort((a, b) => {
      const rank = { high: 3, medium: 2, low: 1, unknown: 0 };
      const diff = rank[b.severity] - rank[a.severity];
      if (diff !== 0) return diff;
      return (b.nonCirculatingOverhangPct ?? -1) - (a.nonCirculatingOverhangPct ?? -1);
    })
    .slice(0, 5);

  return (
    <section className={styles["card"]} aria-label="Portfolio overhang and risk radar">
      <div className={styles["head"]}>
        <div className={styles["headLeft"]}>
          <h2 className={styles["title"]}>Supply Overhang &amp; Authority Risk Radar</h2>
          <span className={styles["sub"]}>
            Top {summary.auditedCount} holdings · {summary.highOverhangCount} high overhang ·{" "}
            {summary.authorityRiskCount} authority · {summary.hedgeableCount} perp-hedgeable
          </span>
        </div>
      </div>

      <ul className={styles["radarList"]}>
        {spotlight.map((row) => (
          <li key={row.mint} className={styles["radarRow"]}>
            <div className={styles["radarMain"]}>
              <div className={styles["radarTokenLine"]}>
                <Link href={tokenPath(row.symbol)} className={styles["symLink"]}>
                  {row.symbol}
                </Link>
                <span className={cx(styles["sevPill"], severityPillClass(row.severity))}>
                  {row.severity === "unknown" ? "Unverified" : row.severity}
                </span>
                <span className={styles["metaText"]}>
                  Overhang: <strong>{formatOverhangPct(row.nonCirculatingOverhangPct)}</strong>
                </span>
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
                ) : row.nonCirculatingOverhangPct === null && row.mintAuthority === null ? (
                  <span className={styles["metaText"]}>
                    Supply breakdown &amp; authority audit unavailable
                  </span>
                ) : (
                  <span className={styles["safeText"]}>No active authority or rug flags</span>
                )}
              </div>
            </div>

            <div className={styles["radarRight"]}>
              {row.perpHedge !== null ? (
                <>
                  <span className={styles["hedgeMeta"]}>
                    {formatShortHedgeBadge(row.perpHedge)}
                  </span>
                  <Link href={perpShortHedgeHref(row.symbol)} className={styles["hedgeBtn"]}>
                    Hedge on Perps →
                  </Link>
                </>
              ) : (
                <span className={styles["metaText"]}>No perp hedge venue</span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
