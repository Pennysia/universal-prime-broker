import Link from "next/link";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { BookmarkButton } from "./BookmarkButton";
import styles from "./TokenCard.module.css";

export interface TokenCardProps {
  readonly token: EnrichedToken;
}

/** Storefront token card with 40px logo, verified badge, tabular price, compact meta row, and full-width DotSpark. */
export function TokenCard({ token }: TokenCardProps) {
  return (
    <div className={styles["wrap"]}>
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
                width={15}
                height={15}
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
        </span>

        <span className={styles["bodyTop"]}>
          <span className={styles["meta"]}>
            <span className={styles["stat"]}>
              <ChangeBadge
                value={token.change24hPct}
                variant="arrow"
                className={styles["change"] ?? ""}
              />
            </span>
            <span className={styles["sep"]} aria-hidden="true" />
            <span className={styles["stat"]}>
              <span className={styles["srOnly"]}>24h volume </span>
              <svg
                className={styles["ico"]}
                width="12"
                height="12"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  d="M12.6 1.8c.6 3.3 3.3 5.4 4.9 7.6 1.3 1.8 2 3.7 2 5.6A7.5 7.5 0 0 1 12 22.5 7.5 7.5 0 0 1 4.5 15c0-2.7 1.2-4.8 2.8-6.4.1 1.9.9 3.2 2.1 3.8-.4-3.9.9-7.6 3.2-10.6zM12 21a3.2 3.2 0 0 0 3.2-3.2c0-1.8-1.3-3-2.4-4.3-.4 1.5-1.4 2.4-2.6 2.9-.9.4-1.4 1.2-1.4 2.1A3.2 3.2 0 0 0 12 21z"
                  fill="currentColor"
                  fillRule="evenodd"
                />
              </svg>
              {formatCompact(token.volume24hUsd)}
            </span>
            <span className={styles["sep"]} aria-hidden="true" />
            <span className={styles["stat"]}>
              <span className={styles["srOnly"]}>Market cap </span>
              {formatCompact(token.marketCapUsd)}
            </span>
          </span>
        </span>

        <DotSpark
          values={token.sparkline24h ?? token.sparkline7d}
          change={token.change24hPct}
          size="card"
          className={styles["spark"] ?? ""}
          label={`24-hour trend for ${token.name}`}
        />
      </Link>
      <BookmarkButton mint={token.mint} symbol={token.symbol} className={styles["bookmark"]} />
    </div>
  );
}
