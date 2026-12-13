"use client";

import Link from "next/link";
import type { EnrichedToken, TokenCategory } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import type { PerpsAccountWire } from "../account/perps-account-api";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { PortfolioAnalytics } from "./PortfolioAnalytics";
import styles from "./pages.module.css";
import type { PortfolioSummary } from "./portfolio-math";

const CAT_BAR_CLASS: Readonly<Record<TokenCategory, string>> = {
  token: "catFillToken",
  stable: "catFillStable",
  wrapped: "catFillWrapped",
  lst: "catFillLst",
  meme: "catFillMeme",
  stock: "catFillStock",
  fund: "catFillFund",
  commodity: "catFillCommodity",
};

export interface PortfolioInsightsProps {
  readonly summary: PortfolioSummary | null;
  readonly savedTokens: readonly EnrichedToken[];
  readonly connectedAddress: string;
  readonly perpsAccount?: PerpsAccountWire | null;
  readonly solChange24hPct?: number | null;
}

/** 8-Category Allocation SVG Bar, Portfolio Risk Analytics, Watchlist Top Movers, and Audit CTA. */
export function PortfolioInsights({
  summary,
  savedTokens,
  connectedAddress,
  perpsAccount = null,
  solChange24hPct = null,
}: PortfolioInsightsProps) {
  const allocations = summary?.allocations ?? [];
  const watchlistMovers = [...savedTokens]
    .filter((t) => t.change24hPct !== null)
    .sort((a, b) => Math.abs(b.change24hPct ?? 0) - Math.abs(a.change24hPct ?? 0))
    .slice(0, 4);

  let cursor = 0;
  const rects = allocations.map((slice) => {
    const x = cursor;
    cursor += slice.sharePct;
    return { ...slice, x };
  });

  return (
    <div className={styles["insightsStack"]}>
      {rects.length > 0 ? (
        <section className={styles["insightCard"]} aria-label="Category allocation">
          <div className={styles["insightHead"]}>
            <span className={styles["insightTitle"]}>Allocation by category</span>
            <span className={styles["statNote"]}>{rects.length} active categories</span>
          </div>
          <svg
            className={styles["allocSvg"]}
            viewBox="0 0 100 8"
            preserveAspectRatio="none"
            role="img"
            aria-label={`Portfolio allocation across ${rects.map((r) => `${r.label} ${r.sharePct.toFixed(1)}%`).join(", ")}`}
          >
            {rects.map((r) => (
              <rect
                key={r.category}
                x={r.x}
                y={0}
                width={r.sharePct}
                height={8}
                className={styles[CAT_BAR_CLASS[r.category]]}
              />
            ))}
          </svg>
          <ul className={styles["allocLegend"]}>
            {rects.map((r) => (
              <li key={r.category} className={styles["allocLegendItem"]}>
                <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
                  <circle cx="4" cy="4" r="4" className={styles[CAT_BAR_CLASS[r.category]]} />
                </svg>
                <span>{r.label}</span>
                <span className={styles["allocPct"]}>{r.sharePct.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <PortfolioAnalytics
        summary={summary}
        perpsAccount={perpsAccount}
        savedTokens={savedTokens}
        solChange24hPct={solChange24hPct}
      />

      <div className={styles["insightsRow"]}>
        {watchlistMovers.length > 0 ? (
          <section className={styles["insightCard"]} aria-label="Watchlist top movers">
            <div className={styles["insightHead"]}>
              <span className={styles["insightTitle"]}>Watchlist top movers (24h)</span>
              <Link href="/bookmarks" className={styles["actionLink"]}>
                Manage →
              </Link>
            </div>
            <ul className={styles["moverPills"]}>
              {watchlistMovers.map((token) => (
                <li key={token.mint}>
                  <Link href={tokenPath(token.symbol)} className={styles["moverPill"]}>
                    <TokenLogo
                      url={token.logoUrl}
                      mint={token.mint}
                      symbol={token.symbol}
                      size={18}
                    />
                    <span className={styles["moverPillSym"]}>{token.symbol}</span>
                    <ChangeBadge value={token.change24hPct} variant="arrow" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section
          className={cx(styles["insightCard"], styles["auditCard"])}
          aria-label="Fill-Quality Audit"
        >
          <div className={styles["auditCopy"]}>
            <span className={styles["insightTitle"]}>Fill-Quality Audit</span>
            <p className={styles["statNote"]}>
              Score this wallet&apos;s past Solana swaps against CoinGecko &amp; GeckoTerminal
              candles to measure execution cost in bps and dollars.
            </p>
          </div>
          <Link
            href={`/report?wallet=${encodeURIComponent(connectedAddress)}`}
            className={styles["primaryLink"]}
          >
            Audit fills →
          </Link>
        </section>
      </div>
    </div>
  );
}
