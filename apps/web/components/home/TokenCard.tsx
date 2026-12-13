import Link from "next/link";
import {
  type EnrichedToken,
  formatCompact,
  formatCompactCount,
  formatUsd,
} from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { BookmarkButton } from "./BookmarkButton";
import styles from "./TokenCard.module.css";

export interface TokenCardProps {
  readonly token: EnrichedToken;
  /** Render as full-width edge-to-edge divider-separated row on mobile (`<= 760px`). */
  readonly edgeToEdge?: boolean;
  /** Omit MCap and Holders (used inside the search dropdown strip: price, 24h %, and chart only). */
  readonly compact?: boolean;
}

/** Storefront token card: 40px logo, verified badge, price, 24h % (plus optional MCap/Holders), and DotSpark. */
export function TokenCard({ token, edgeToEdge = false, compact = false }: TokenCardProps) {
  return (
    <div className={cx(styles["wrap"], edgeToEdge && styles["edge"])}>
      <Link href={tokenPath(token.symbol)} className={styles["card"]} prefetch={false}>
        <span className={styles["head"]}>
          <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={40} />
          <span className={styles["id"]}>
            <span className={styles["nameRow"]}>
              <span className={styles["name"]}>{token.name}</span>
              {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
              <img
                className={styles["verified"]}
                src="/brand/verified-badge.png"
                width={18}
                height={18}
                alt="Verified"
              />
            </span>
            <span className={styles["sym"]}>{token.symbol}</span>
          </span>
        </span>

        <span className={styles["priceRow"]}>
          <data className={styles["price"]} value={token.priceUsd ?? undefined}>
            {formatUsd(token.priceUsd)}
          </data>
          <ChangeBadge
            value={token.change24hPct}
            variant="arrow"
            className={styles["change"] ?? ""}
          />
        </span>

        <DotSpark
          values={token.sparkline24h ?? token.sparkline7d}
          change={token.change24hPct}
          size="card"
          className={styles["spark"] ?? ""}
          label={`24-hour trend for ${token.name}`}
        />

        {!compact ? (
          <span className={styles["bodyTop"]}>
            <span className={styles["meta"]}>
              <span className={styles["stat"]}>
                <span className={styles["mcapLabel"]}>MCap</span>
                {formatCompact(token.marketCapUsd)}
              </span>
              <span className={styles["sep"]} aria-hidden="true" />
              <span className={styles["stat"]} title="24h volume">
                <svg
                  className={styles["ico"]}
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M12.5 2.2c.7 3.4 3.4 5.5 5 7.7 1.2 1.7 2 3.6 2 5.5a7.5 7.5 0 0 1-15 0c0-2.6 1.2-4.8 2.8-6.4.1 1.9.8 3.2 2.1 3.8-.5-3.9.9-7.5 3.1-10.6Z" />
                </svg>
                {formatCompact(token.volume24hUsd)}
                <span className={styles["srOnly"]}> 24h volume</span>
              </span>
              <span className={styles["sep"]} aria-hidden="true" />
              <span className={styles["stat"]}>
                <svg
                  className={styles["ico"]}
                  width="14"
                  height="13"
                  viewBox="0 0 26 24"
                  aria-hidden="true"
                >
                  <circle cx="17.5" cy="8" r="3.4" fill="currentColor" opacity="0.6" />
                  <path d="M11.6 20.5a6 6 0 0 1 12 0z" fill="currentColor" opacity="0.6" />
                  <circle cx="9.5" cy="7.5" r="4" fill="currentColor" />
                  <path d="M2 21a7.5 7.5 0 0 1 15 0z" fill="currentColor" />
                </svg>
                {formatCompactCount(token.holders)}
                <span className={styles["srOnly"]}> holders</span>
              </span>
            </span>
          </span>
        ) : null}
      </Link>
      <BookmarkButton mint={token.mint} symbol={token.symbol} className={styles["bookmark"]} />
    </div>
  );
}
