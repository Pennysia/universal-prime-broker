import type { TokenInfo } from "@upb/core/model/amount";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatCompact, formatUsd, type TokenMarketData } from "../../lib/market/catalog";
import { isSafeHref, poolUrl, tokenUrl } from "../../lib/ui/links";
import { ChangeBadge } from "../visuals/Change";
import { categoryMetaFor } from "./amount-math";
import {
  formatIsoDateShort,
  projectProfileLinks,
  type TokenProfileData,
  type TokenTier,
} from "./profile-types";
import styles from "./TokenInfoPanels.module.css";
import { buildSafetyChecks, CATEGORY_DESCRIPTIONS, marketRank } from "./token-about-helpers";

export interface TokenAboutPanelProps {
  readonly token: TokenInfo;
  readonly market?: TokenMarketData | null;
  readonly allTokens?: readonly TokenInfo[];
  readonly marketByMint?: ReadonlyMap<string, TokenMarketData>;
  readonly profile?: TokenProfileData | null;
  readonly sentiment?: ReactNode;
  readonly depth?: ReactNode;
}

/** About tab: Market data, Sentiment & fundamentals, execution depth, and Token details. */
export function TokenAboutPanel({
  token,
  market = null,
  allTokens = [],
  marketByMint,
  profile = null,
  sentiment = null,
  depth = null,
}: TokenAboutPanelProps) {
  const category = categoryMetaFor(token.symbol);
  const explorerLinks = [
    { label: "View on Solscan", href: tokenUrl(token.mint) },
    {
      label: "CoinGecko",
      href:
        token.coingeckoId === null
          ? null
          : `https://www.coingecko.com/en/coins/${encodeURIComponent(token.coingeckoId)}`,
    },
    {
      label: "GeckoTerminal Pool",
      href: token.referencePool === null ? null : poolUrl(token.referencePool),
    },
  ].filter((item): item is { label: string; href: string } => item.href !== null);

  const turnoverPct =
    market !== null &&
    market.volume24hUsd !== null &&
    market.marketCapUsd !== null &&
    market.marketCapUsd > 0
      ? (market.volume24hUsd / market.marketCapUsd) * 100
      : null;

  const overall =
    marketByMint && allTokens.length > 0
      ? marketRank(token.mint, allTokens, marketByMint)
      : { rank: null, total: 0 };
  const peers = allTokens.filter((item) => categoryMetaFor(item.symbol).slug === category.slug);
  const inType =
    marketByMint && peers.length > 0
      ? marketRank(token.mint, peers, marketByMint)
      : { rank: null, total: 0 };
  const comparePeer = token.symbol === "SOL" ? "JUP" : "SOL";
  const tokenProgramLabel =
    profile?.tier === "ecosystem" && profile.program === null
      ? "—"
      : token.program === "token-2022"
        ? "Token-2022"
        : "SPL Token";
  const decimalsLabel =
    profile?.tier === "ecosystem" && profile.decimals === null ? "—" : token.decimals;
  const description =
    profile?.description ??
    CATEGORY_DESCRIPTIONS[category.slug] ??
    "Reviewed Solana token quoted across independent liquidity venues.";
  const projectLinks = projectProfileLinks(profile, token.coingeckoId, isSafeHref).filter(
    (item) => item.label !== "CoinGecko",
  );
  const genesisLabel = formatIsoDateShort(profile?.genesisDate);

  return (
    <div className={styles["aboutStack"]}>
      <section className={styles["section"]} aria-labelledby="pd-market-data">
        <h3 id="pd-market-data" className={styles["sectionTitle"]}>
          Market data
        </h3>
        <dl className={styles["facts"]}>
          <div className={styles["factRow"]}>
            <dt>Market cap</dt>
            <dd className={styles["factStack"]}>
              <span>{formatCompact(market?.marketCapUsd ?? profile?.marketCapUsd ?? null)}</span>
              {profile?.marketCapRank != null ? (
                <span className={styles["factNote"]}>
                  Global rank #{profile.marketCapRank} on CoinGecko
                  {overall.rank !== null ? ` · #${overall.rank} of ${overall.total} listed` : ""}
                </span>
              ) : overall.rank !== null ? (
                <span className={styles["factNote"]}>
                  #{overall.rank} of {overall.total} listed tokens by market cap
                </span>
              ) : null}
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Volume 24h</dt>
            <dd>{formatCompact(market?.volume24hUsd ?? null)}</dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Volume / market cap</dt>
            <dd>{turnoverPct === null ? "—" : `${turnoverPct.toFixed(2)}%`}</dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>24h range</dt>
            <dd>
              {market?.low24hUsd != null && market?.high24hUsd != null
                ? `${formatUsd(market.low24hUsd)} – ${formatUsd(market.high24hUsd)}`
                : "—"}
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>In its type</dt>
            <dd className={styles["factStack"]}>
              <span>
                {inType.rank !== null ? `#${inType.rank} of ${inType.total} in ` : "In "}
                <Link href={`/explore?cat=${category.id}`} className={styles["link"]}>
                  {category.label}
                </Link>
              </span>
              {market?.change24hPct != null ? (
                <span className={styles["factNote"]}>
                  <ChangeBadge value={market.change24hPct} variant="arrow" period="24h" />
                </span>
              ) : null}
            </dd>
          </div>
        </dl>
        <p className={styles["footnote"]}>
          Market figures from CoinGecko.{" "}
          <Link
            href={`/compare?tokens=${encodeURIComponent(`${token.symbol},${comparePeer}`)}`}
            className={styles["link"]}
          >
            Compare {token.symbol} with {comparePeer}
          </Link>
        </p>
      </section>

      {sentiment}

      {depth}

      <section className={styles["section"]} aria-labelledby="pd-token-facts">
        <h3 id="pd-token-facts" className={styles["sectionTitle"]}>
          Token details
        </h3>
        <dl className={styles["facts"]}>
          <div className={styles["factRow"]}>
            <dt>Category</dt>
            <dd>
              <Link href={`/explore?cat=${category.id}`} className={styles["link"]}>
                {category.label}
              </Link>
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Mint address</dt>
            <dd className={styles["mono"]}>{token.mint}</dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Token program</dt>
            <dd>{tokenProgramLabel}</dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Decimals</dt>
            <dd>{decimalsLabel}</dd>
          </div>
          {genesisLabel !== null ? (
            <div className={styles["factRow"]}>
              <dt>Genesis date</dt>
              <dd>{genesisLabel}</dd>
            </div>
          ) : null}
          {projectLinks.length > 0 ? (
            <div className={styles["factRow"]}>
              <dt>Project links</dt>
              <dd className={styles["explorers"]}>
                {projectLinks.map((item) => (
                  <a
                    key={item.label}
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles["link"]}
                  >
                    {item.label}
                  </a>
                ))}
              </dd>
            </div>
          ) : null}
          <div className={styles["factRow"]}>
            <dt>Explorer</dt>
            <dd className={styles["explorers"]}>
              {explorerLinks.map((item) => (
                <a
                  key={item.label}
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles["link"]}
                >
                  {item.label}
                </a>
              ))}
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Chart data</dt>
            <dd>
              OHLCV and pool liquidity:{" "}
              <a
                href="https://www.geckoterminal.com"
                target="_blank"
                rel="noopener noreferrer"
                className={styles["link"]}
              >
                GeckoTerminal
              </a>
              . Reference prices:{" "}
              <a
                href="https://www.coingecko.com"
                target="_blank"
                rel="noopener noreferrer"
                className={styles["link"]}
              >
                CoinGecko
              </a>
              .
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Description</dt>
            <dd className={styles["desc"]}>{description}</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

/** Safety checks tab content: hairline-divided checklist documenting execution and listing guards. */
export function TokenSafetyPanel({
  token,
  tier = "reviewed",
}: {
  readonly token: TokenInfo;
  readonly tier?: TokenTier;
}) {
  const checks = buildSafetyChecks(token, tier);

  return (
    <div className={styles["panel"]}>
      <h2 className={styles["panelTitle"]}>Safety & execution checks</h2>
      <ul className={styles["checks"]}>
        {checks.map((check) => (
          <li key={check.label} className={styles["checkItem"]}>
            <span className={styles["checkOk"]} aria-hidden="true">
              ✓
            </span>
            <div className={styles["checkBody"]}>
              <strong className={styles["checkLabel"]}>{check.label}</strong>
              <span className={styles["checkDetail"]}>{check.detail}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
