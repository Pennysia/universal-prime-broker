"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { isSafeHref } from "../../lib/ui/links";
import {
  formatSignedUsdDecimal,
  type PerpsAccountPositionWire,
  perpManageHref,
} from "../account/perps-account-api";
import type { NewsArticleWire } from "../markets/intelligence-types";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./PortfolioBagIntel.module.css";
import {
  formatBufferBpsPct,
  formatNewsAge,
  formatSignedUsdDelta,
  holdingDecisionMetrics,
  matchBagNews,
  perpLiquidationBufferBps,
} from "./portfolio-bag-intel";
import type { PortfolioHolding } from "./portfolio-math";

export interface PortfolioBagBriefProps {
  readonly holdings: readonly PortfolioHolding[];
  readonly perpsPositions: readonly PerpsAccountPositionWire[];
  readonly news: readonly NewsArticleWire[];
  readonly nowMs?: number;
}

function NewsListRow({
  article,
  tag,
  nowMs,
}: {
  readonly article: NewsArticleWire;
  readonly tag?: string | undefined;
  readonly nowMs: number;
}) {
  const age = formatNewsAge(article.postedAt, nowMs);
  return (
    <li className={styles["newsRow"]}>
      <div className={styles["newsLeft"]}>
        {tag ? <span className={styles["symTag"]}>{tag}</span> : null}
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
      </div>
      <span className={styles["newsMeta"]}>
        {[article.sourceName, age].filter(Boolean).join(" · ")}
      </span>
    </li>
  );
}

/**
 * Compact portfolio-native intelligence card: live bag pulse (24h P&L, 24h range meter, perp
 * liquidation buffer) + tight hairline headlines filtered specifically to tokens in your bag.
 */
export function PortfolioBagBrief(props: PortfolioBagBriefProps) {
  const { holdings, perpsPositions, news, nowMs = 0 } = props;
  const [selectedSymbol, setSelectedSymbol] = useState<string>("all");
  const [showBroader, setShowBroader] = useState(false);

  const bagSymbols = useMemo(
    () =>
      [
        ...new Set([
          ...holdings.map((h) => h.token.symbol),
          ...perpsPositions.map((p) => p.symbol),
        ]),
      ].slice(0, 8),
    [holdings, perpsPositions],
  );

  const activeHoldings = useMemo(
    () =>
      selectedSymbol === "all"
        ? holdings.slice(0, 4)
        : holdings.filter((h) => h.token.symbol === selectedSymbol),
    [holdings, selectedSymbol],
  );

  const activePerps = useMemo(
    () =>
      selectedSymbol === "all"
        ? perpsPositions.slice(0, 3)
        : perpsPositions.filter((p) => p.symbol === selectedSymbol),
    [perpsPositions, selectedSymbol],
  );

  const newsMatch = useMemo(
    () =>
      matchBagNews(
        selectedSymbol === "all" ? holdings : activeHoldings,
        selectedSymbol === "all" ? perpsPositions : activePerps,
        news,
        5,
      ),
    [holdings, activeHoldings, perpsPositions, activePerps, news, selectedSymbol],
  );

  if (holdings.length === 0 && perpsPositions.length === 0) return null;

  const effectiveNow = nowMs > 0 ? nowMs : Date.now();
  const showingBagNews = !showBroader && newsMatch.bagNews.length > 0;

  return (
    <section className={styles["briefCard"]} aria-label="Intelligence for your holdings">
      <div className={styles["briefHead"]}>
        <div className={styles["briefTitleGroup"]}>
          <h2 className={styles["briefTitle"]}>For your bag</h2>
          <span className={styles["briefSub"]}>
            Live position pulse &amp; headlines filtered to what you hold
          </span>
        </div>
        <Link href="/explore?tab=markets" className={styles["scopeToggle"]}>
          Full market intel →
        </Link>
      </div>

      {bagSymbols.length > 1 ? (
        <fieldset className={styles["tokenFilterBar"]} aria-label="Filter intelligence by holding">
          <button
            type="button"
            aria-pressed={selectedSymbol === "all"}
            className={cx(styles["filterPill"], selectedSymbol === "all" && styles["filterPillOn"])}
            onClick={() => setSelectedSymbol("all")}
          >
            All holdings
          </button>
          {bagSymbols.map((sym) => (
            <button
              key={sym}
              type="button"
              aria-pressed={selectedSymbol === sym}
              className={cx(styles["filterPill"], selectedSymbol === sym && styles["filterPillOn"])}
              onClick={() => setSelectedSymbol(sym)}
            >
              {sym}
            </button>
          ))}
        </fieldset>
      ) : null}

      <div className={styles["pulseGrid"]}>
        {activeHoldings.map((h) => {
          const metrics = holdingDecisionMetrics(h);
          const pnlText = formatSignedUsdDelta(metrics.pnl24hUsd);
          return (
            <div key={h.token.mint} className={styles["pulseTile"]}>
              <div className={styles["pulseTop"]}>
                <Link href={tokenPath(h.token.symbol)} className={styles["pulseSym"]}>
                  <TokenLogo
                    url={h.token.logoUrl}
                    mint={h.token.mint}
                    symbol={h.token.symbol}
                    size={20}
                  />
                  <span>{h.token.symbol}</span>
                </Link>
                <ChangeBadge value={h.token.change24hPct} variant="arrow" />
              </div>

              <div className={styles["pulseStats"]}>
                <span>
                  24h impact{" "}
                  <strong
                    className={
                      metrics.pnl24hUsd !== null
                        ? metrics.pnl24hUsd >= 0
                          ? styles["pos"]
                          : styles["neg"]
                        : undefined
                    }
                  >
                    {pnlText ?? "—"}
                  </strong>
                </span>
                <span>Vol {formatCompact(h.token.volume24hUsd)}</span>
              </div>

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
                    <span>L {formatUsd(h.token.low24hUsd)}</span>
                    <span>24h range</span>
                    <span>H {formatUsd(h.token.high24hUsd)}</span>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}

        {activePerps.map((pos) => {
          const liqBufBps = perpLiquidationBufferBps(pos);
          return (
            <div key={`${pos.venue}-${pos.symbol}-${pos.side}`} className={styles["pulseTile"]}>
              <div className={styles["pulseTop"]}>
                <Link href={perpManageHref(pos.symbol, 5)} className={styles["pulseSym"]}>
                  <span>
                    {pos.symbol}-PERP {pos.side === "long" ? "Long" : "Short"}
                  </span>
                </Link>
                <strong
                  className={pos.unrealizedPnlUsd?.startsWith("-") ? styles["neg"] : styles["pos"]}
                >
                  {formatSignedUsdDecimal(pos.unrealizedPnlUsd)}
                </strong>
              </div>
              <div className={styles["pulseStats"]}>
                <span>Mark {pos.markPriceUsd !== null ? `$${pos.markPriceUsd}` : "—"}</span>
                <span
                  className={liqBufBps !== null && liqBufBps < 1_200n ? styles["warn"] : undefined}
                >
                  {liqBufBps !== null ? `${formatBufferBpsPct(liqBufBps)} to liq` : "No liq price"}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {news.length > 0 ? (
        <div className={styles["newsBlock"]}>
          <div className={styles["newsHead"]}>
            <span className={styles["newsLabel"]}>
              {showingBagNews
                ? `Headlines mentioning your ${selectedSymbol === "all" ? "holdings" : selectedSymbol}`
                : "Broader crypto headlines (none directly mentioning your held tokens right now)"}
            </span>
            {newsMatch.bagNews.length > 0 && newsMatch.broaderNews.length > 0 ? (
              <button
                type="button"
                className={styles["scopeToggle"]}
                onClick={() => setShowBroader((prev) => !prev)}
              >
                {showBroader ? "Back to my bag" : "Show broader market"}
              </button>
            ) : null}
          </div>

          {showingBagNews ? (
            <ul className={styles["newsList"]}>
              {newsMatch.bagNews.map(({ article, matchedSymbols }) => (
                <NewsListRow
                  key={article.url}
                  article={article}
                  tag={matchedSymbols[0]}
                  nowMs={effectiveNow}
                />
              ))}
            </ul>
          ) : newsMatch.broaderNews.length > 0 ? (
            <ul className={styles["newsList"]}>
              {newsMatch.broaderNews.slice(0, 3).map((article) => (
                <NewsListRow key={article.url} article={article} nowMs={effectiveNow} />
              ))}
            </ul>
          ) : (
            <p className={styles["emptyNote"]}>No live headlines available right now.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
