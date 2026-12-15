"use client";

import Link from "next/link";
import {
  type EnrichedToken,
  formatCompact,
  formatCompactCount,
  formatUsd,
} from "../../lib/market/catalog";
import { formatMaxLeverageBadge } from "../../lib/perps/token-perps";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { ResponsiveDotSpark } from "../visuals/ResponsiveDotSpark";
import styles from "./pages.module.css";

export interface StarButtonProps {
  readonly symbol: string;
  readonly saved: boolean;
  readonly onToggle: () => void;
  readonly className?: string | undefined;
}

/** Standalone bookmark button placed beside (never inside) a token link. */
export function StarButton({ symbol, saved, onToggle, className }: StarButtonProps) {
  return (
    <button
      type="button"
      className={cx(styles["starBtn"], saved && styles["starBtnActive"], className)}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}
      onClick={onToggle}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill={saved ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M6 4h12a1 1 0 0 1 1 1v15.5l-7-4.5-7 4.5V5a1 1 0 0 1 1-1z" />
      </svg>
    </button>
  );
}

function FlameIcon() {
  return (
    <svg
      className={styles["cardMetaIcon"]}
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12.5 2.2c.7 3.4 3.4 5.5 5 7.7 1.2 1.7 2 3.6 2 5.5a7.5 7.5 0 0 1-15 0c0-2.6 1.2-4.8 2.8-6.4.1 1.9.8 3.2 2.1 3.8-.5-3.9.9-7.5 3.1-10.6Z" />
    </svg>
  );
}

function HoldersIcon() {
  return (
    <svg
      className={styles["cardMetaIcon"]}
      width="13"
      height="12"
      viewBox="0 0 26 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="9.5" cy="7.5" r="4" />
      <path d="M2 20.5c0-3.8 3.2-6.5 7.5-6.5s7.5 2.7 7.5 6.5v1H2v-1z" />
      <circle cx="18.5" cy="8.5" r="3" />
      <path d="M18.5 14c2.9 0 5.5 1.9 5.5 5v2.5h-5.2v-1c0-2.1-.9-4.1-2.4-5.5.6-.6 1.3-1 2.1-1z" />
    </svg>
  );
}

export interface TokenCardProps {
  readonly token: EnrichedToken;
  readonly saved: boolean;
  readonly onToggleBookmark: (mint: string) => void;
}

/** Hairline Pennysia token card matching homepage Explore: 40px logo, price, 24h% | MCap | Holders, DotSpark. */
export function TokenCard({ token, saved, onToggleBookmark }: TokenCardProps) {
  const href = tokenPath(token.symbol);
  const maxLev = formatMaxLeverageBadge(token.perps);
  const sparkValues =
    token.sparkline24h && token.sparkline24h.length >= 2 ? token.sparkline24h : token.sparkline7d;

  return (
    <div className={styles["tokenCardWrap"]}>
      <Link href={href} className={styles["tokenCard"]}>
        <div className={styles["cardHead"]}>
          <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={40} />
          <div className={styles["cardIdText"]}>
            <span className={styles["cardNameRow"]}>
              <span className={styles["cardName"]}>{token.name}</span>
              {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
              <img
                className={styles["verified"]}
                src="/brand/verified-badge.png"
                width={18}
                height={18}
                alt="Verified"
              />
            </span>
            <span className={styles["cardSymRow"]}>
              <span className={styles["cardSym"]}>{token.symbol}</span>
              {maxLev !== null ? (
                <span
                  className={styles["cardLevBadge"]}
                  title={`Up to ${maxLev} perpetual leverage`}
                >
                  {maxLev}
                </span>
              ) : null}
            </span>
          </div>
        </div>

        <div className={styles["cardMetrics"]}>
          <span className={styles["cardPrice"]}>{formatUsd(token.priceUsd)}</span>
          <ChangeBadge
            value={token.change24hPct}
            variant="arrow"
            className={styles["cardChange"] ?? ""}
          />
        </div>

        <div className={styles["cardSparkWrap"]}>
          <ResponsiveDotSpark
            values={sparkValues}
            change={token.change24hPct}
            size="card"
            defaultWidth={250}
            defaultHeight={88}
            pitchX={4.6}
            className={styles["cardSpark"]}
            label={`${token.symbol} 24h price trend`}
          />
        </div>

        <div className={styles["cardMetaRow"]}>
          <span className={styles["cardMetaItem"]} title="Market cap">
            <span className={styles["cardMetaLabel"]}>MCap</span>
            <span>{formatCompact(token.marketCapUsd)}</span>
          </span>
          <span className={styles["cardMetaSep"]} aria-hidden="true" />
          <span className={styles["cardMetaItem"]} title="24h volume">
            <FlameIcon />
            <span>{formatCompact(token.volume24hUsd)}</span>
          </span>
          <span className={styles["cardMetaSep"]} aria-hidden="true" />
          <span className={styles["cardMetaItem"]} title="Holders">
            <HoldersIcon />
            <span>{formatCompactCount(token.holders)}</span>
          </span>
        </div>
      </Link>

      <StarButton
        symbol={token.symbol}
        saved={saved}
        onToggle={() => onToggleBookmark(token.mint)}
        className={styles["cardBookmark"]}
      />
    </div>
  );
}
