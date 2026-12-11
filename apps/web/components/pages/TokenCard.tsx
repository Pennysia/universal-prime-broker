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
}

/** Standalone bookmark star button placed beside (never inside) a token link. */
export function StarButton({ symbol, saved, onToggle }: StarButtonProps) {
  return (
    <button
      type="button"
      className={cx(styles["starBtn"], saved && styles["starBtnActive"])}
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
        <path d="M12 3.5l2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3.5z" />
      </svg>
    </button>
  );
}

export interface TokenCardProps {
  readonly token: EnrichedToken;
  readonly saved: boolean;
  readonly onToggleBookmark: (mint: string) => void;
}

/** Unfilled hairline Pennysia token card with 40px logo, live metrics, star toggle, and DotSpark. */
export function TokenCard({ token, saved, onToggleBookmark }: TokenCardProps) {
  const href = tokenPath(token.symbol);
  const sparkValues = token.sparkline24h ?? token.sparkline7d;

  return (
    <article className={styles["tokenCard"]}>
      <div className={styles["cardTop"]}>
        <Link href={href} className={styles["cardIdLink"]}>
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
        </Link>
        <StarButton
          symbol={token.symbol}
          saved={saved}
          onToggle={() => onToggleBookmark(token.mint)}
        />
      </div>

      <div className={styles["cardMetrics"]}>
        <span className={styles["cardPrice"]}>{formatUsd(token.priceUsd)}</span>
        <ChangeBadge value={token.change24hPct} variant="pill" />
      </div>

      <div className={styles["cardMetaRow"]}>
        <span>24h vol {formatCompact(token.volume24hUsd)}</span>
        <span>MCap {formatCompact(token.marketCapUsd)}</span>
      </div>

      <Link href={href} className={styles["cardSparkWrap"]} aria-label={`Trade ${token.symbol}`}>
        <DotSpark
          values={sparkValues}
          change={token.change24hPct}
          size="card"
          label={`${token.symbol} 24h price trend`}
        />
      </Link>
    </article>
  );
}
