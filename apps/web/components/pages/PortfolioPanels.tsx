"use client";

import Link from "next/link";
import { Fragment, type ReactNode, useState } from "react";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import type { NewsArticleWire } from "../markets/intelligence-types";
import { HistoricalValuationLookup } from "../portfolio/HistoricalValuationLookup";
import type { PortfolioHoldingRiskWire } from "../portfolio/portfolio-risk-api";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { HoldingBriefDrawer } from "./HoldingBriefDrawer";
import bagStyles from "./PortfolioBagIntel.module.css";
import styles from "./pages.module.css";
import { formatSignedUsdDelta, holdingDecisionMetrics } from "./portfolio-bag-intel";
import type { PortfolioSummary } from "./portfolio-math";
import { StarButton } from "./TokenCard";

const formatShare = (pct: number | null) =>
  pct === null ? "—" : pct < 0.1 ? "<0.1%" : `${pct.toFixed(1)}%`;

export interface HoldingsPanelProps {
  readonly connected: boolean;
  readonly summary: PortfolioSummary | null;
  readonly loadError: boolean;
  readonly news?: readonly NewsArticleWire[];
  readonly riskByMint?: ReadonlyMap<string, PortfolioHoldingRiskWire>;
  readonly safetySection?: ReactNode;
  readonly nowMs?: number;
}

export function HoldingsPanel(props: HoldingsPanelProps) {
  const { connected, summary, loadError, news = [], riskByMint, safetySection, nowMs = 0 } = props;
  const [expandedMint, setExpandedMint] = useState<string | null>(null);
  return (
    <section
      id="portfolio-panel-holdings"
      role="tabpanel"
      aria-labelledby="portfolio-tab-holdings"
      className={styles["pfTabStack"]}
    >
      {!connected ? (
        <p className={styles["mutedText"]}>
          Sign in from the top bar to see your live Solana holdings and order history.
        </p>
      ) : loadError && summary === null ? (
        <p className={styles["notice"]} role="alert">
          Could not load balances from Solana RPC right now. Your funds are unaffected.
        </p>
      ) : summary === null ? (
        <div className={styles["emptyPanel"]} role="status">
          <p className={styles["emptyBody"]}>Loading balances from Solana RPC…</p>
        </div>
      ) : summary.holdings.length === 0 ? (
        <div className={styles["emptyPanel"]}>
          <h2 className={styles["emptyTitle"]}>No reviewed tokens held</h2>
          <p className={styles["emptyBody"]}>
            This wallet currently holds zero balance across Pennysia&apos;s reviewed Solana tokens.
          </p>
          <Link href="/" className={styles["ghostLink"]}>
            Explore tokens →
          </Link>
        </div>
      ) : (
        <>
          <div className={styles["tableWrap"]}>
            <table className={styles["table"]}>
              <thead>
                <tr>
                  {[
                    ["Token", undefined],
                    ["Price", styles["num"]],
                    ["24h", styles["num"]],
                    ["7d", cx(styles["num"], styles["colHideMd"])],
                    ["Balance", styles["num"]],
                    ["Value", styles["num"]],
                    ["Share", styles["num"]],
                    ["Action", styles["num"]],
                  ].map(([label, cls]) => (
                    <th key={label} scope="col" className={cls}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {summary.holdings.map((row) => {
                  const isOpen = expandedMint === row.token.mint;
                  const metrics = holdingDecisionMetrics(row);
                  const pnlText = formatSignedUsdDelta(metrics.pnl24hUsd);
                  const toggleIntel = () =>
                    setExpandedMint((prev) => (prev === row.token.mint ? null : row.token.mint));
                  return (
                    <Fragment key={row.token.mint}>
                      <tr>
                        <td>
                          <Link href={tokenPath(row.token.symbol)} className={styles["tokenCell"]}>
                            <span className={styles["logo28"]}>
                              <TokenLogo
                                url={row.token.logoUrl}
                                mint={row.token.mint}
                                symbol={row.token.symbol}
                                size={32}
                              />
                            </span>
                            <span className={styles["tokenCellText"]}>
                              <span className={styles["tokenName"]}>{row.token.symbol}</span>
                              <span className={styles["tokenSub"]}>{row.token.name}</span>
                            </span>
                          </Link>
                        </td>
                        <td className={styles["num"]}>{formatUsd(row.token.priceUsd)}</td>
                        <td className={styles["num"]}>
                          <ChangeBadge value={row.token.change24hPct} variant="arrow" />
                          {pnlText !== null ? (
                            <span
                              className={cx(
                                bagStyles["pnlSub"],
                                metrics.pnl24hUsd !== null && metrics.pnl24hUsd >= 0
                                  ? bagStyles["pos"]
                                  : bagStyles["neg"],
                              )}
                            >
                              {pnlText}
                            </span>
                          ) : null}
                        </td>
                        <td className={cx(styles["num"], styles["sparkCell"], styles["colHideMd"])}>
                          <DotSpark
                            values={row.token.sparkline7d ?? row.token.sparkline24h}
                            change={row.token.change7dPct ?? row.token.change24hPct}
                            size="mini"
                            label={`${row.token.symbol} 7d trend`}
                          />
                        </td>
                        <td className={styles["num"]}>{row.balanceText}</td>
                        <td className={cx(styles["num"], styles["priceCell"])}>
                          {formatUsd(row.valueUsd)}
                        </td>
                        <td className={styles["num"]}>{formatShare(row.sharePct)}</td>
                        <td className={styles["num"]}>
                          <div className={bagStyles["rowActions"]}>
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              className={cx(
                                bagStyles["intelToggle"],
                                isOpen && bagStyles["intelToggleOn"],
                              )}
                              onClick={toggleIntel}
                            >
                              {isOpen ? "Hide" : "Intel"}
                            </button>
                            <Link
                              href={tokenPath(row.token.symbol)}
                              className={styles["actionLink"]}
                            >
                              Swap →
                            </Link>
                          </div>
                        </td>
                      </tr>
                      {isOpen ? (
                        <HoldingBriefDrawer
                          holding={row}
                          news={news}
                          colSpan={8}
                          nowMs={nowMs}
                          risk={riskByMint?.get(row.token.mint) ?? null}
                        />
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {summary.unpricedCount > 0 ? (
            <p className={styles["footNote"]}>
              {summary.unpricedCount}{" "}
              {summary.unpricedCount === 1 ? "holding has" : "holdings have"} no live price right
              now and {summary.unpricedCount === 1 ? "is" : "are"} excluded from the total.
            </p>
          ) : null}
        </>
      )}
      {safetySection}
      <HistoricalValuationLookup holdings={summary?.holdings ?? []} nowMs={nowMs} />
    </section>
  );
}

export function WatchlistTabPanel({
  savedTokens,
  onToggle,
}: {
  readonly savedTokens: readonly EnrichedToken[];
  readonly onToggle: (mint: string) => void;
}) {
  return (
    <section
      id="portfolio-panel-watchlist"
      role="tabpanel"
      aria-labelledby="portfolio-tab-watchlist"
      className={styles["pfTabStack"]}
    >
      {savedTokens.length === 0 ? (
        <div className={styles["emptyPanel"]}>
          <h2 className={styles["emptyTitle"]}>Nothing on your watchlist yet</h2>
          <p className={styles["emptyBody"]}>
            Bookmark any reviewed token on the Watchlist or Category pages to track its live price
            and 24-hour trend here.
          </p>
          <div className={styles["quickRow"]}>
            <Link href="/bookmarks" className={styles["primaryLink"]}>
              Manage watchlist
            </Link>
            <Link href="/" className={styles["ghostLink"]}>
              Explore tokens
            </Link>
          </div>
        </div>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                {[
                  ["Token", undefined],
                  ["Price", styles["num"]],
                  ["24h", styles["num"]],
                  ["24h Volume", styles["num"]],
                  ["Trend", styles["num"]],
                  ["Action", styles["num"]],
                ].map(([label, cls]) => (
                  <th key={label} scope="col" className={cls}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {savedTokens.map((token) => (
                <tr key={token.mint}>
                  <td>
                    <Link href={tokenPath(token.symbol)} className={styles["tokenCell"]}>
                      <span className={styles["logo28"]}>
                        <TokenLogo
                          url={token.logoUrl}
                          mint={token.mint}
                          symbol={token.symbol}
                          size={32}
                        />
                      </span>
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
                    <ChangeBadge value={token.change24hPct} variant="arrow" />
                  </td>
                  <td className={styles["num"]}>{formatCompact(token.volume24hUsd)}</td>
                  <td className={cx(styles["num"], styles["sparkCell"])}>
                    <DotSpark
                      values={token.sparkline24h ?? token.sparkline7d}
                      change={token.change24hPct}
                      size="mini"
                      label={`${token.symbol} 24h trend`}
                    />
                  </td>
                  <td className={styles["num"]}>
                    <div className={styles["rowActions"]}>
                      <Link href={tokenPath(token.symbol)} className={styles["actionLink"]}>
                        Trade →
                      </Link>
                      <StarButton
                        symbol={token.symbol}
                        saved
                        onToggle={() => onToggle(token.mint)}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
