"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import { formatCompact, formatUsd, type TokenMarketData } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { openGlobalSearch } from "../shell/search/SearchShortcut";
import { CopyAddress } from "../ui/CopyAddress";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import type { TokenTier } from "./profile-types";
import styles from "./TokenHeader.module.css";
import { TokenHeaderActions } from "./TokenHeaderActions";

export interface TokenHeaderProps {
  readonly token: TokenInfo;
  readonly market: TokenMarketData | null;
  readonly tier?: TokenTier;
  readonly bookmarked: boolean;
  readonly onToggleBookmark: () => void;
}

/**
 * Unified top-card header for `/t/[symbol]`:
 * - Left: clickable logo + name/symbol switcher (opens global search), verified badge, bookmark, copyable mint
 * - Middle: inline horizontal stats strip (Price, 1D change, Market cap, Volume 24H, 24H range)
 * - Right: outbound tracker icon links + Explorer dropdown
 */
export function TokenHeader({
  token,
  market,
  tier = "reviewed",
  bookmarked,
  onToggleBookmark,
}: TokenHeaderProps) {
  const rangeText =
    market?.low24hUsd != null && market?.high24hUsd != null
      ? `${formatUsd(market.low24hUsd)} – ${formatUsd(market.high24hUsd)}`
      : "—";

  return (
    <header className={styles["head"]}>
      <div className={styles["identity"]}>
        <button
          type="button"
          className={styles["logoBtn"]}
          aria-label={`Switch token (currently ${token.name} ${token.symbol})`}
          title="Switch token"
          onClick={openGlobalSearch}
        >
          <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={40} />
        </button>
        <div className={styles["idText"]}>
          <div className={styles["nameRow"]}>
            <button
              type="button"
              className={styles["switcherBtn"]}
              aria-label={`Switch token (${token.name} ${token.symbol})`}
              title="Switch token"
              onClick={openGlobalSearch}
            >
              <h1 className={styles["title"]}>
                {token.name} <span className={styles["sym"]}>{token.symbol}</span>
              </h1>
              <svg
                className={styles["switchChev"]}
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            {tier === "reviewed" ? (
              <button
                type="button"
                className={styles["verifiedBtn"]}
                aria-describedby="verified-token-tip"
              >
                {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
                <img
                  src="/brand/verified-badge.png"
                  width={19}
                  height={19}
                  alt="Verified"
                  className={styles["verified"]}
                />
                <span id="verified-token-tip" role="tooltip" className={styles["tip"]}>
                  Verified in Pennysia's reviewed Solana token list.
                </span>
              </button>
            ) : (
              <button
                type="button"
                className={styles["verifiedBtn"]}
                aria-describedby="ecosystem-token-tip"
              >
                <span className={styles["ecoPill"]}>Ecosystem</span>
                <span id="ecosystem-token-tip" role="tooltip" className={styles["tip"]}>
                  Solana ecosystem token indexed via CoinGecko. Verify mint before trading.
                </span>
              </button>
            )}
            <button
              type="button"
              className={cx(styles["bookmarkBtn"], bookmarked && styles["bookmarkOn"])}
              aria-pressed={bookmarked}
              aria-label={
                bookmarked
                  ? `Remove ${token.symbol} from watchlist`
                  : `Bookmark ${token.symbol} to watchlist`
              }
              title={bookmarked ? "Saved to watchlist" : "Save to watchlist"}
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
            </button>
          </div>
          <CopyAddress address={token.mint} />
        </div>
      </div>

      <dl className={styles["stats"]} aria-label="Live market stats">
        <div className={cx(styles["stat"], styles["statPrice"])}>
          <dt className={styles["statLabel"]}>Price</dt>
          <dd className={styles["priceValue"]}>
            <data value={market?.priceUsd ?? ""}>{formatUsd(market?.priceUsd ?? null)}</data>
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt className={styles["statLabel"]}>1D change</dt>
          <dd className={styles["statValue"]}>
            <ChangeBadge value={market?.change24hPct ?? null} variant="arrow" />
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt className={styles["statLabel"]}>Market cap</dt>
          <dd className={styles["statValue"]}>{formatCompact(market?.marketCapUsd ?? null)}</dd>
        </div>
        <div className={styles["stat"]}>
          <dt className={styles["statLabel"]}>Volume 24H</dt>
          <dd className={styles["statValue"]}>{formatCompact(market?.volume24hUsd ?? null)}</dd>
        </div>
        <div className={styles["stat"]}>
          <dt className={styles["statLabel"]}>24H range</dt>
          <dd className={styles["statValue"]}>{rangeText}</dd>
        </div>
      </dl>

      <TokenHeaderActions token={token} />
    </header>
  );
}
