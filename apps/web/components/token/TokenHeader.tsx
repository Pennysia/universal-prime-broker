"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import Link from "next/link";
import { formatCompact, formatUsd, type TokenMarketData } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { poolUrl, tokenUrl } from "../../lib/ui/links";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { categoryMetaFor } from "./amount-math";
import styles from "./TokenHeader.module.css";

export interface TokenBreadcrumbBarProps {
  readonly token: TokenInfo;
  readonly bookmarked: boolean;
  readonly onToggleBookmark: () => void;
}

/** Top breadcrumb row (`Store / Category / Symbol`) with icon links and bookmark toggle. */
export function TokenBreadcrumbBar({
  token,
  bookmarked,
  onToggleBookmark,
}: TokenBreadcrumbBarProps) {
  const category = categoryMetaFor(token.symbol);
  const solscanHref = tokenUrl(token.mint);
  const geckoPoolHref = token.referencePool === null ? null : poolUrl(token.referencePool);
  const coingeckoHref =
    token.coingeckoId === null
      ? null
      : `https://www.coingecko.com/en/coins/${encodeURIComponent(token.coingeckoId)}`;
  const hasLinks = solscanHref !== null || coingeckoHref !== null || geckoPoolHref !== null;

  return (
    <div className={styles["crumbsRow"]}>
      <nav aria-label="Breadcrumb" className={styles["crumbs"]}>
        <Link href="/">Store</Link>
        <span aria-hidden="true">/</span>
        <Link href={`/category/${category.slug}`}>{category.label}</Link>
        <span aria-hidden="true">/</span>
        <span className={styles["crumbCurrent"]} aria-current="page">
          {token.symbol}
        </span>
      </nav>

      <div className={styles["extLinks"]}>
        {solscanHref === null ? null : (
          <a
            href={solscanHref}
            target="_blank"
            rel="noopener noreferrer"
            className={styles["linkIcon"]}
            aria-label="Solscan (opens in a new tab)"
            title="Solscan"
          >
            {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
            <img
              src="/brand/sites/solscan.png"
              width={18}
              height={18}
              alt=""
              className={styles["siteIcon"]}
            />
          </a>
        )}
        {coingeckoHref === null ? null : (
          <a
            href={coingeckoHref}
            target="_blank"
            rel="noopener noreferrer"
            className={styles["linkIcon"]}
            aria-label="CoinGecko (opens in a new tab)"
            title="CoinGecko"
          >
            {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
            <img
              src="/brand/sites/coingecko.png"
              width={18}
              height={18}
              alt=""
              className={styles["siteIcon"]}
            />
          </a>
        )}
        {geckoPoolHref === null ? null : (
          <a
            href={geckoPoolHref}
            target="_blank"
            rel="noopener noreferrer"
            className={styles["linkIcon"]}
            aria-label="GeckoTerminal Pool (opens in a new tab)"
            title="GeckoTerminal Pool"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 3v18h18" />
              <path d="m7 14 4-4 3 3 5-6" />
            </svg>
            <span className={styles["srOnly"]}>GeckoTerminal Pool</span>
          </a>
        )}
        {hasLinks ? <span className={styles["vDivider"]} aria-hidden="true" /> : null}
        <button
          type="button"
          className={cx(styles["bookmarkBtn"], bookmarked && styles["bookmarkOn"])}
          aria-pressed={bookmarked}
          aria-label={
            bookmarked
              ? `Remove ${token.symbol} from watchlist`
              : `Bookmark ${token.symbol} to watchlist`
          }
          onClick={onToggleBookmark}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill={bookmarked ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M19 21 12 16 5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
          </svg>
          <span>{bookmarked ? "Saved" : "Save"}</span>
        </button>
      </div>
    </div>
  );
}

export interface TokenIdentityHeaderProps {
  readonly token: TokenInfo;
  readonly market: TokenMarketData | null;
}

/** Token identity (44px logo, name, symbol, verified badge tooltip) + live market stats row. */
export function TokenIdentityHeader({ token, market }: TokenIdentityHeaderProps) {
  const stats = [
    { key: "price", label: "Price", value: formatUsd(market?.priceUsd ?? null) },
    {
      key: "change24h",
      label: "Change 24h",
      value: <ChangeBadge value={market?.change24hPct ?? null} variant="pill" />,
    },
    { key: "cap", label: "Market cap", value: formatCompact(market?.marketCapUsd ?? null) },
    { key: "vol", label: "Volume 24h", value: formatCompact(market?.volume24hUsd ?? null) },
    { key: "high", label: "24h High", value: formatUsd(market?.high24hUsd ?? null) },
    { key: "low", label: "24h Low", value: formatUsd(market?.low24hUsd ?? null) },
  ] as const;

  return (
    <header className={styles["head"]}>
      <div className={styles["identity"]}>
        <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={44} />
        <div className={styles["idText"]}>
          <div className={styles["nameRow"]}>
            <h1 className={styles["title"]}>
              {token.name} <span className={styles["sym"]}>{token.symbol}</span>
            </h1>
            <button
              type="button"
              className={styles["verifiedBtn"]}
              aria-describedby="verified-token-tip"
            >
              {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
              <img
                src="/brand/verified-badge.png"
                width={18}
                height={18}
                alt="Verified"
                className={styles["verified"]}
              />
              <span id="verified-token-tip" role="tooltip" className={styles["tip"]}>
                Verified: this mint is in Pennysia's reviewed Solana token list.
              </span>
            </button>
          </div>
          <div className={styles["priceRow"]}>
            <data className={styles["livePrice"]} value={market?.priceUsd ?? ""}>
              {formatUsd(market?.priceUsd ?? null)}
            </data>
            <ChangeBadge value={market?.change24hPct ?? null} variant="pill" period="24h" />
          </div>
        </div>
      </div>

      <dl
        className={styles["stats"]}
        aria-label="Live market stats"
        title="Market stats refresh from live market feeds."
      >
        {stats.map((stat) => (
          <div key={stat.key} className={styles["stat"]}>
            <dt className={styles["statLabel"]}>{stat.label}</dt>
            <dd className={styles["statValue"]}>{stat.value}</dd>
          </div>
        ))}
      </dl>
    </header>
  );
}
