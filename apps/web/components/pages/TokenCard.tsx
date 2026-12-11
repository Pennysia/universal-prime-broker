"use client";

import Link from "next/link";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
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

export interface TokenCardProps {
  readonly token: EnrichedToken;
  readonly saved: boolean;
  readonly onToggleBookmark: (mint: string) => void;
}

/** Hairline Pennysia token card matching homepage Explore: 40px logo, live metrics, and full-bleed DotSpark. */
export function TokenCard({ token, saved, onToggleBookmark }: TokenCardProps) {
  const href = tokenPath(token.symbol);
  const sparkValues = token.sparkline24h ?? token.sparkline7d;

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
                width={15}
                height={15}
                alt="Verified"
              />
            </span>
            <span className={styles["cardSym"]}>{token.symbol}</span>
          </div>
        </div>

        <div className={styles["cardMetrics"]}>
          <span className={styles["cardPrice"]}>{formatUsd(token.priceUsd)}</span>
          <ChangeBadge value={token.change24hPct} variant="pill" />
        </div>

        <div className={styles["cardMetaRow"]}>
          <span>Vol {formatCompact(token.volume24hUsd)}</span>
          <span className={styles["cardMetaSep"]} aria-hidden="true" />
          <span>MCap {formatCompact(token.marketCapUsd)}</span>
        </div>

        <div className={styles["cardSparkWrap"]}>
          <DotSpark
            values={sparkValues}
            change={token.change24hPct}
            size="card"
            className={styles["cardSpark"]}
            label={`${token.symbol} 24h price trend`}
          />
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
