"use client";

import Link from "next/link";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { isSafeHref } from "../../lib/ui/links";
import type { NewsArticleWire } from "../markets/intelligence-types";
import {
  formatOverhangPct,
  formatShortHedgeBadge,
  type PortfolioHoldingRiskWire,
  perpShortHedgeHref,
} from "../portfolio/portfolio-risk-api";
import { ChangeBadge } from "../visuals/Change";
import styles from "./PortfolioBagIntel.module.css";
import { formatNewsAge, holdingDecisionMetrics, newsForHolding } from "./portfolio-bag-intel";
import type { PortfolioHolding } from "./portfolio-math";

export interface HoldingBriefDrawerProps {
  readonly holding: PortfolioHolding;
  readonly news: readonly NewsArticleWire[];
  readonly colSpan: number;
  readonly nowMs?: number;
  readonly risk?: PortfolioHoldingRiskWire | null;
}

function authorityText(flag: "yes" | "no" | null): string {
  if (flag === "yes") return "Active";
  if (flag === "no") return "Revoked";
  return "—";
}

/** Expandable inline decision brief rendered inside the Holdings table when a row is expanded. */
export function HoldingBriefDrawer({
  holding,
  news,
  colSpan,
  nowMs = 0,
  risk = null,
}: HoldingBriefDrawerProps) {
  const { token } = holding;
  const metrics = holdingDecisionMetrics(holding);
  const tokenNews = newsForHolding(holding, news, 2);
  const effectiveNow = nowMs > 0 ? nowMs : Date.now();
  const baseHref = tokenPath(token.symbol);
  const hedgeHref = perpShortHedgeHref(token.symbol);

  return (
    <tr className={styles["drawerRow"]}>
      <td colSpan={colSpan}>
        <div className={styles["drawerGrid"]}>
          <div>
            <dl className={styles["drawerFacts"]}>
              <div className={styles["drawerFact"]}>
                <dt>Market cap</dt>
                <dd>{formatCompact(token.marketCapUsd)}</dd>
              </div>
              <div className={styles["drawerFact"]}>
                <dt>24h volume</dt>
                <dd>{formatCompact(token.volume24hUsd)}</dd>
              </div>
              <div className={styles["drawerFact"]}>
                <dt>7d move</dt>
                <dd>
                  <ChangeBadge value={token.change7dPct} variant="arrow" />
                </dd>
              </div>
              <div className={styles["drawerFact"]}>
                <dt>Liquidity</dt>
                <dd>{formatCompact(token.liquidityUsd)}</dd>
              </div>
              <div className={styles["drawerFact"]}>
                <dt>Buy flow</dt>
                <dd>
                  {token.buySharePct !== null ? `${Math.round(token.buySharePct)}% buys` : "—"}
                </dd>
              </div>
              <div className={styles["drawerFact"]}>
                <dt>Vol / MCap</dt>
                <dd>
                  {metrics.volToMcapPct !== null ? `${metrics.volToMcapPct.toFixed(1)}%` : "—"}
                </dd>
              </div>
            </dl>

            {metrics.rangePct !== null ? (
              <div className={styles["rangeWrap"]}>
                <svg
                  className={styles["rangeSvg"]}
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <rect x={0} y={2} width={100} height={2} rx={1} fill="var(--border-strong)" />
                  <rect
                    x={Math.max(0, Math.min(92, metrics.rangePct - 4))}
                    y={0}
                    width={8}
                    height={6}
                    rx={3}
                    fill="var(--text)"
                  />
                </svg>
                <div className={styles["rangeLabels"]}>
                  <span>24h Low {formatUsd(token.low24hUsd)}</span>
                  <span>{Math.round(metrics.rangePct)}% of range</span>
                  <span>24h High {formatUsd(token.high24hUsd)}</span>
                </div>
              </div>
            ) : null}

            {risk !== null ? (
              <div className={styles["riskStrip"]}>
                <dl className={styles["drawerFacts"]}>
                  <div className={styles["drawerFact"]}>
                    <dt>Non-circ. overhang</dt>
                    <dd>{formatOverhangPct(risk.nonCirculatingOverhangPct)}</dd>
                  </div>
                  <div className={styles["drawerFact"]}>
                    <dt>Mint / Freeze</dt>
                    <dd>
                      {authorityText(risk.mintAuthority)} / {authorityText(risk.freezeAuthority)}
                    </dd>
                  </div>
                  <div className={styles["drawerFact"]}>
                    <dt>GT / RugCheck</dt>
                    <dd>
                      {risk.gtScore !== null ? `GT ${Math.round(risk.gtScore)}` : "—"}
                      {risk.rugCheck !== null
                        ? risk.rugCheck.dangerCount > 0
                          ? ` · ${risk.rugCheck.dangerCount} danger`
                          : risk.rugCheck.warnCount > 0
                            ? ` · ${risk.rugCheck.warnCount} warn`
                            : " · Clean"
                        : ""}
                    </dd>
                  </div>
                </dl>

                <div className={styles["riskFlags"]}>
                  {risk.topNonCirculatingWallet !== null ? (
                    <span className={styles["riskChip"]}>
                      Top locked: {risk.topNonCirculatingWallet.label}
                      {risk.topNonCirculatingWallet.pctOfTotal !== null
                        ? ` (${risk.topNonCirculatingWallet.pctOfTotal.toFixed(1)}%)`
                        : ""}
                    </span>
                  ) : null}
                  {risk.flags.map((flag) => (
                    <span
                      key={flag}
                      className={cx(
                        styles["riskChip"],
                        risk.severity === "high"
                          ? styles["riskChipDanger"]
                          : styles["riskChipWarn"],
                      )}
                    >
                      {flag}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className={styles["drawerRight"]}>
            <span className={styles["newsLabel"]}>Latest on {token.symbol}</span>
            {tokenNews.length > 0 ? (
              <ul className={styles["newsList"]}>
                {tokenNews.map((article) => {
                  const age = formatNewsAge(article.postedAt, effectiveNow);
                  return (
                    <li key={article.url} className={styles["newsRow"]}>
                      {isSafeHref(article.url) ? (
                        <a
                          href={article.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles["newsLink"]}
                        >
                          {article.title}
                        </a>
                      ) : (
                        <span className={styles["newsLink"]}>{article.title}</span>
                      )}
                      <span className={styles["newsMeta"]}>
                        {[article.sourceName, age].filter(Boolean).join(" · ")}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={styles["emptyNote"]}>
                No breaking headlines specifically mention {token.symbol} right now.
              </p>
            )}

            <div className={styles["drawerActions"]}>
              <Link
                href={baseHref}
                className={cx(styles["decisionBtn"], styles["decisionBtnPrimary"])}
              >
                Buy more {token.symbol} →
              </Link>
              <Link href={`${baseHref}?side=sell`} className={styles["decisionBtn"]}>
                Sell / Trim
              </Link>
              <Link href={hedgeHref} className={styles["decisionBtn"]}>
                Hedge on Perps
              </Link>
              {risk?.perpHedge !== null && risk?.perpHedge !== undefined ? (
                <span className={styles["hedgeVenueTag"]}>
                  {formatShortHedgeBadge(risk.perpHedge)}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </td>
    </tr>
  );
}
