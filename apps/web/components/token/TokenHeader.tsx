"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import { useEffect, useRef, useState } from "react";
import { formatCompact, formatUsd, type TokenMarketData } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { isSafeHref, poolUrl, tokenUrl } from "../../lib/ui/links";
import { CopyAddress } from "../ui/CopyAddress";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { solanafmUrl } from "./depth/types";
import type { TokenTier } from "./profile-types";
import styles from "./TokenHeader.module.css";

export interface TokenHeaderProps {
  readonly token: TokenInfo;
  readonly market: TokenMarketData | null;
  readonly tier?: TokenTier;
  readonly bookmarked: boolean;
  readonly onToggleBookmark: () => void;
}

function solanaExplorerUrl(mint: string): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(mint)}`;
}

/**
 * Unified top-card header for `/t/[symbol]`:
 * - Left: 40px logo, name, symbol, verified badge tooltip, bookmark toggle, copyable mint
 * - Middle: inline horizontal stats strip (Price, 1D change, Market cap, Volume 24H, 24H range)
 * - Right: outbound tracker icon links + Explorer dropdown (Solscan, SolanaFM, Solana Explorer)
 */
export function TokenHeader({
  token,
  market,
  tier = "reviewed",
  bookmarked,
  onToggleBookmark,
}: TokenHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const coingeckoHref =
    token.coingeckoId === null
      ? null
      : `https://www.coingecko.com/en/coins/${encodeURIComponent(token.coingeckoId)}`;
  const geckoPoolHref = token.referencePool === null ? null : poolUrl(token.referencePool);
  const explorers = [
    { id: "solscan", label: "Solscan", href: tokenUrl(token.mint) },
    { id: "solanafm", label: "SolanaFM", href: solanafmUrl(token.mint) },
    { id: "solana", label: "Solana Explorer", href: solanaExplorerUrl(token.mint) },
    ...(geckoPoolHref !== null
      ? [{ id: "gecko-pool", label: "GeckoTerminal Pool", href: geckoPoolHref }]
      : []),
  ].filter(
    (item): item is { id: string; label: string; href: string } =>
      item.href !== null && isSafeHref(item.href),
  );

  const rangeText =
    market?.low24hUsd != null && market?.high24hUsd != null
      ? `${formatUsd(market.low24hUsd)} – ${formatUsd(market.high24hUsd)}`
      : "—";

  return (
    <header className={styles["head"]}>
      <div className={styles["identity"]}>
        <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={40} />
        <div className={styles["idText"]}>
          <div className={styles["nameRow"]}>
            <h1 className={styles["title"]}>
              {token.name} <span className={styles["sym"]}>{token.symbol}</span>
            </h1>
            {tier === "reviewed" ? (
              <button
                type="button"
                className={styles["verifiedBtn"]}
                aria-describedby="verified-token-tip"
              >
                {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
                <img
                  src="/brand/verified-badge.png"
                  width={16}
                  height={16}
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

      <div className={styles["actions"]}>
        {coingeckoHref !== null ? (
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
        ) : null}
        {geckoPoolHref !== null ? (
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
        ) : null}

        {explorers.length > 0 ? (
          <div ref={menuRef} className={styles["explorerWrap"]}>
            <button
              type="button"
              className={styles["explorerBtn"]}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
              </svg>
              <span>Explorer</span>
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={cx(styles["caret"], menuOpen && styles["caretOpen"])}
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            {menuOpen ? (
              <div
                className={styles["explorerMenu"]}
                role="menu"
                aria-label={`${token.symbol} explorers`}
              >
                {explorers.map((item) => (
                  <a
                    key={item.id}
                    role="menuitem"
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles["explorerItem"]}
                    onClick={() => setMenuOpen(false)}
                  >
                    <span>{item.label}</span>
                    <span className={styles["explorerExt"]} aria-hidden="true">
                      ↗
                    </span>
                  </a>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </header>
  );
}
