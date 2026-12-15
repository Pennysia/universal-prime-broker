import Link from "next/link";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./HeroIntelCards.module.css";

export interface HeroIntelGlobal {
  readonly totalMarketCapUsd: number | null;
  readonly totalVolume24hUsd: number | null;
  readonly marketCapChange24hPct: number | null;
  readonly btcDominancePct: number | null;
  readonly ethDominancePct: number | null;
  readonly solDominancePct: number | null;
  readonly activeCryptocurrencies?: number | null;
  readonly marketsCount?: number | null;
}

export interface HeroIntelDefi {
  readonly defiMarketCapUsd: number | null;
  readonly tradingVolume24hUsd: number | null;
  readonly defiDominancePct: number | null;
  readonly topCoinName: string | null;
}

export interface HeroIntelFearGreed {
  readonly value: number;
  readonly classification: string;
  readonly observedAt: number;
}

export interface HeroIntelTrendingCoin {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly solanaMint: string | null;
  readonly reviewedSymbol: string | null;
}

export interface HeroIntelMover extends HeroIntelTrendingCoin {
  readonly volume24hUsd: number | null;
}

export interface HeroIntelPool {
  readonly poolAddress: string;
  readonly name: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly baseTokenMint: string | null;
}

export interface HeroIntelNews {
  readonly title: string;
  readonly url: string;
  readonly imageUrl?: string | null;
  readonly sourceName: string | null;
  readonly author: string | null;
  readonly postedAt: number | null;
  readonly relatedCoinIds: readonly string[];
}

export interface HeroIntelligenceData {
  readonly global: HeroIntelGlobal | null;
  readonly defi?: HeroIntelDefi | null;
  readonly fearGreed?: HeroIntelFearGreed | null;
  readonly cryptoSentiment?: {
    readonly upPct: number | null;
    readonly downPct: number | null;
  } | null;
  readonly solSentiment: { readonly upPct: number | null; readonly downPct: number | null } | null;
  readonly gainers: readonly HeroIntelMover[];
  readonly losers: readonly HeroIntelMover[];
  readonly trending: { readonly coins: readonly HeroIntelTrendingCoin[] } | null;
  readonly trendingPools: readonly HeroIntelPool[];
  readonly news: readonly HeroIntelNews[];
  readonly articles?: readonly HeroIntelNews[];
  readonly observedAt: number;
  readonly source: "coingecko" | null;
}

/** Resolves a CoinGecko item to its Solana token page when matched, else the fallback route. */
export function resolveIntelTokenHref(
  item: { readonly reviewedSymbol: string | null; readonly solanaMint: string | null },
  fallbackHref: string,
): string {
  const key = item.reviewedSymbol ?? item.solanaMint;
  return key !== null && key.length > 0 ? tokenPath(key) : fallbackHref;
}

/** Formats a relative timestamp against a reference snapshot time (deterministic across SSR). */
export function formatRelativeAge(postedAt: number | null, referenceMs: number): string {
  if (postedAt === null || !Number.isFinite(postedAt) || !Number.isFinite(referenceMs)) return "";
  const diffSec = Math.max(0, Math.floor((referenceMs - postedAt) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

type IntelProps = { readonly intelligence: HeroIntelligenceData | null };
type BarProps = { readonly buys: number | null; readonly sells: number | null };

function BuySellBar({ buys, sells }: BarProps) {
  if (buys === null || sells === null) return null;
  const total = buys + sells;
  if (total <= 0) return null;
  const buyPct = Math.round((buys / total) * 100);
  const buyW = Math.round((buys / total) * 44);
  return (
    <span className={styles["ratioWrap"]}>
      <svg
        className={styles["ratioBar"]}
        width="44"
        height="5"
        viewBox="0 0 44 5"
        role="img"
        aria-label={`${buyPct}% buys, ${100 - buyPct}% sells`}
      >
        <rect x="0" y="0" width="44" height="5" rx="2.5" fill="var(--chart-down)" />
        <rect x="0" y="0" width={buyW} height="5" rx="2.5" fill="var(--chart-up)" />
      </svg>
      <span>{buyPct}% B</span>
    </span>
  );
}

/** Hero card combining live CoinGecko trending coins and trending Solana DEX pools. */
export function TrendingPoolsCard({ intelligence }: IntelProps) {
  const coins = intelligence?.trending?.coins.slice(0, 5) ?? [];
  const pools = intelligence?.trendingPools.slice(0, 4) ?? [];

  return (
    <section className={styles["card"]} aria-labelledby="hcard-trending">
      <div className={styles["head"]}>
        <h2 id="hcard-trending" className={styles["title"]}>
          Trending &amp; Solana pools
        </h2>
        <span className={styles["tag"]}>Live</span>
      </div>

      <div className={styles["cols"]}>
        <div className={styles["col"]}>
          <h3 className={styles["colTitle"]}>Trending coins</h3>
          {coins.length === 0 ? (
            <p className={styles["emptyNote"]}>Live CoinGecko trending coins —</p>
          ) : (
            <ol className={styles["list"]}>
              {coins.map((coin, i) => (
                <li key={coin.id}>
                  <Link
                    href={resolveIntelTokenHref(coin, "/explore?tab=rankings#trending")}
                    className={styles["coinRow"]}
                    prefetch={false}
                  >
                    <span className={styles["rank"]}>{i + 1}</span>
                    <TokenLogo
                      url={coin.logoUrl}
                      mint={coin.solanaMint}
                      symbol={coin.symbol}
                      size={22}
                    />
                    <span className={styles["coinMeta"]}>
                      <span className={styles["coinSym"]}>{coin.symbol}</span>
                      <span className={styles["coinSub"]}>{formatUsd(coin.priceUsd)}</span>
                    </span>
                    <ChangeBadge value={coin.change24hPct} variant="arrow" />
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className={styles["col"]}>
          <h3 className={styles["colTitle"]}>Solana DEX pools</h3>
          {pools.length === 0 ? (
            <p className={styles["emptyNote"]}>Live Solana DEX pool activity —</p>
          ) : (
            <ul className={styles["list"]}>
              {pools.map((pool) => {
                const href =
                  pool.baseTokenMint !== null
                    ? tokenPath(pool.baseTokenMint)
                    : "/explore?tab=markets&section=pools";
                return (
                  <li key={pool.poolAddress}>
                    <Link href={href} className={styles["poolRow"]} prefetch={false}>
                      <span className={styles["poolTop"]}>
                        <span className={styles["poolName"]}>{pool.name}</span>
                        <ChangeBadge value={pool.change24hPct} variant="arrow" />
                      </span>
                      <span className={styles["poolBottom"]}>
                        <span>
                          {pool.dex ? <span className={styles["dexTag"]}>{pool.dex}</span> : null}{" "}
                          Vol {formatCompact(pool.volume24hUsd)}
                        </span>
                        <BuySellBar buys={pool.buys24h} sells={pool.sells24h} />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className={styles["foot"]}>
        <p className={styles["footNote"]}>
          CoinGecko trending search &amp; live Solana on-chain pool flow.
        </p>
        <Link
          href="/explore?tab=rankings#trending"
          className={styles["primaryBtn"]}
          prefetch={false}
        >
          Trending &amp; pools →
        </Link>
      </div>
    </section>
  );
}

/** Hero card displaying top CoinGecko crypto news headlines with safe external links. */
export function MarketNewsCard({ intelligence }: IntelProps) {
  const articles = (intelligence?.news ?? [])
    .filter((a) => a.url.startsWith("https://"))
    .slice(0, 5);
  const refMs = intelligence?.observedAt ?? 0;

  return (
    <section className={styles["card"]} aria-labelledby="hcard-news">
      <div className={styles["head"]}>
        <h2 id="hcard-news" className={styles["title"]}>
          Market news
        </h2>
        <span className={styles["tag"]}>Live</span>
      </div>

      {articles.length === 0 ? (
        <p className={styles["emptyNote"]}>Live CoinGecko headlines load automatically —</p>
      ) : (
        <ul className={styles["newsList"]} aria-label="Latest crypto headlines">
          {articles.map((article) => {
            const age = formatRelativeAge(article.postedAt, refMs);
            return (
              <li key={article.url}>
                <a
                  href={article.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles["newsLink"]}
                >
                  <span className={styles["newsTitle"]}>{article.title}</span>
                  <span className={styles["newsMeta"]}>
                    <span className={styles["sourcePill"]}>
                      {article.sourceName ?? "CoinGecko"}
                    </span>
                    {age ? <span>{age}</span> : null}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}

      <div className={styles["foot"]}>
        <p className={styles["footNote"]}>
          Live crypto headlines via CoinGecko. External links open in a new tab.
        </p>
        <Link
          href="/explore?tab=markets&section=news"
          className={styles["primaryBtn"]}
          prefetch={false}
        >
          All news &amp; markets →
        </Link>
      </div>
    </section>
  );
}
