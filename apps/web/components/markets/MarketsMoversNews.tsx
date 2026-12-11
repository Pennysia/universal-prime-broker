"use client";

import Link from "next/link";
import { formatUsd } from "../../lib/market/catalog";
import { Badge } from "../ui/Badge";
import { ChangeBadge } from "../visuals/Change";
import {
  type EnrichedMoverWire,
  type MarketIntelligenceWire,
  moverTokenHref,
} from "./intelligence-types";
import styles from "./MarketsHub.module.css";
import { MarketsNewsSection } from "./MarketsNewsSection";
import { TrendingPoolsCard } from "./MarketsTrendingPools";

function CoinMark({
  logoUrl,
  symbol,
}: {
  readonly logoUrl: string | null;
  readonly symbol: string;
}) {
  if (logoUrl !== null) {
    return (
      // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
      <img src={logoUrl} alt="" width={24} height={24} className={styles["coinLogo"]} />
    );
  }
  return (
    <span className={styles["coinFallback"]} aria-hidden="true">
      {symbol.slice(0, 2)}
    </span>
  );
}

function MoverList({
  title,
  items,
  emptyText,
}: {
  readonly title: string;
  readonly items: readonly EnrichedMoverWire[];
  readonly emptyText: string;
}) {
  return (
    <div className={styles["panel"]}>
      <div className={styles["panelHead"]}>
        <h3>{title}</h3>
        <span className={styles["sectionHint"]}>24h top coins</span>
      </div>
      {items.length === 0 ? (
        <p className={styles["emptyInline"]}>{emptyText}</p>
      ) : (
        <ul className={styles["moverList"]}>
          {items.slice(0, 8).map((item) => {
            const href = moverTokenHref(item);
            const inner = (
              <>
                <span className={styles["moverId"]}>
                  <CoinMark logoUrl={item.logoUrl} symbol={item.symbol} />
                  <span className={styles["moverNames"]}>
                    <span className={styles["moverSymRow"]}>
                      <span className={styles["moverSym"]}>{item.symbol}</span>
                      {href !== null ? <Badge tone="neutral">Solana</Badge> : null}
                    </span>
                    <span className={styles["moverName"]}>{item.name}</span>
                  </span>
                </span>
                <span className={styles["moverNums"]}>
                  <span className={styles["moverPrice"]}>{formatUsd(item.priceUsd)}</span>
                  <ChangeBadge value={item.change24hPct} variant="arrow" />
                </span>
              </>
            );
            return (
              <li key={item.id}>
                {href !== null ? (
                  <Link href={href} className={styles["moverRow"]}>
                    {inner}
                  </Link>
                ) : (
                  <div className={styles["moverRowStatic"]}>{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export interface MarketsMoversNewsProps {
  readonly intelligence: MarketIntelligenceWire | null;
  readonly nowMs: number;
}

/** Movers (#movers), Trending Coins & Solana Pools (#trending), and Live News (#news). */
export function MarketsMoversNews({ intelligence, nowMs }: MarketsMoversNewsProps) {
  const gainers = intelligence?.gainers ?? [];
  const losers = intelligence?.losers ?? [];
  const trendingCoins = intelligence?.trending?.coins ?? [];
  const trendingCategories = intelligence?.trending?.categories ?? [];
  const trendingPools = intelligence?.trendingPools ?? [];
  const news = intelligence?.news ?? [];

  return (
    <>
      <section id="movers" className={styles["section"]} aria-labelledby="movers-heading">
        <div className={styles["sectionHead"]}>
          <h2 id="movers-heading">Top gainers &amp; losers</h2>
          <span className={styles["sectionHint"]}>
            Solana-matched tokens open directly on Pennysia
          </span>
        </div>
        <div className={styles["twoCol"]}>
          <MoverList
            title="Top gainers (24h)"
            items={gainers}
            emptyText="No gainers available right now."
          />
          <MoverList
            title="Top losers (24h)"
            items={losers}
            emptyText="No losers available right now."
          />
        </div>
      </section>

      <section id="trending" className={styles["section"]} aria-labelledby="trending-heading">
        <div className={styles["sectionHead"]}>
          <h2 id="trending-heading">Trending coins &amp; Solana DEX pools</h2>
          <span className={styles["sectionHint"]}>
            CoinGecko search momentum + on-chain pool flow
          </span>
        </div>
        <div className={styles["trendingGrid"]}>
          <div className={styles["panel"]}>
            <div className={styles["panelHead"]}>
              <h3>Trending search</h3>
              <span className={styles["sectionHint"]}>Top {trendingCoins.length}</span>
            </div>
            {trendingCoins.length === 0 ? (
              <p className={styles["emptyInline"]}>No trending coins returned right now.</p>
            ) : (
              <ul className={styles["moverList"]}>
                {trendingCoins.slice(0, 8).map((coin) => {
                  const href = moverTokenHref(coin);
                  const inner = (
                    <>
                      <span className={styles["moverId"]}>
                        <CoinMark logoUrl={coin.logoUrl} symbol={coin.symbol} />
                        <span className={styles["moverNames"]}>
                          <span className={styles["moverSymRow"]}>
                            <span className={styles["moverSym"]}>{coin.symbol}</span>
                            {coin.marketCapRank !== null ? (
                              <span className={styles["rankTag"]}>#{coin.marketCapRank}</span>
                            ) : null}
                            {href !== null ? <Badge tone="neutral">Solana</Badge> : null}
                          </span>
                          <span className={styles["moverName"]}>{coin.name}</span>
                        </span>
                      </span>
                      <span className={styles["moverNums"]}>
                        <span className={styles["moverPrice"]}>{formatUsd(coin.priceUsd)}</span>
                        <ChangeBadge value={coin.change24hPct} variant="arrow" />
                      </span>
                    </>
                  );
                  return (
                    <li key={coin.id}>
                      {href !== null ? (
                        <Link href={href} className={styles["moverRow"]}>
                          {inner}
                        </Link>
                      ) : (
                        <div className={styles["moverRowStatic"]}>{inner}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {trendingCategories.length > 0 ? (
              <ul className={styles["catPills"]} aria-label="Trending categories">
                {trendingCategories.map((c) => (
                  <li key={c.id} className={styles["catPill"]}>
                    <span>{c.name}</span>
                    <ChangeBadge value={c.change24hPct} variant="arrow" />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <TrendingPoolsCard pools={trendingPools} />
        </div>
      </section>

      <MarketsNewsSection news={news} nowMs={nowMs} />
    </>
  );
}
