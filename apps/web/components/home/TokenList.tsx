import Link from "next/link";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { BookmarkButton } from "./BookmarkButton";
import styles from "./TokenList.module.css";

export interface TokenListProps {
  readonly tokens: readonly EnrichedToken[];
}

/** Tabular market list view with 7d DotSpark trend and watchlist toggle. */
export function TokenList({ tokens }: TokenListProps) {
  return (
    <div className={styles["wrap"]}>
      <table className={styles["table"]}>
        <thead>
          <tr>
            <th scope="col" className={styles["th"]}>
              Token
            </th>
            <th scope="col" className={styles["thNum"]}>
              Price
            </th>
            <th scope="col" className={styles["thNum"]}>
              24h
            </th>
            <th scope="col" className={styles["thNum"]}>
              7d
            </th>
            <th scope="col" className={styles["thNum"]}>
              24h Volume
            </th>
            <th scope="col" className={styles["thNum"]}>
              Market Cap
            </th>
            <th scope="col" className={styles["thNum"]}>
              7d Trend
            </th>
            <th scope="col" className={styles["thWatch"]}>
              Watchlist
            </th>
          </tr>
        </thead>
        <tbody>
          {tokens.map((token) => (
            <tr key={token.mint} className={styles["row"]}>
              <td className={styles["td"]}>
                <Link
                  href={tokenPath(token.symbol)}
                  className={styles["tokenLink"]}
                  prefetch={false}
                >
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={32}
                  />
                  <span className={styles["names"]}>
                    <span className={styles["symRow"]}>
                      <span className={styles["sym"]}>{token.symbol}</span>
                      {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
                      <img
                        className={styles["verified"]}
                        src="/brand/verified-badge.png"
                        width={14}
                        height={14}
                        alt="Verified"
                      />
                    </span>
                    <span className={styles["name"]}>{token.name}</span>
                  </span>
                </Link>
              </td>
              <td className={styles["tdNum"]}>
                <span className={styles["price"]}>{formatUsd(token.priceUsd)}</span>
              </td>
              <td className={styles["tdNum"]}>
                <ChangeBadge value={token.change24hPct} variant="arrow" />
              </td>
              <td className={styles["tdNum"]}>
                <ChangeBadge value={token.change7dPct} variant="arrow" />
              </td>
              <td className={styles["tdNum"]}>{formatCompact(token.volume24hUsd)}</td>
              <td className={styles["tdNum"]}>{formatCompact(token.marketCapUsd)}</td>
              <td className={styles["tdSpark"]}>
                <span className={styles["sparkCell"]}>
                  <DotSpark
                    values={token.sparkline7d}
                    change={token.change7dPct ?? token.change24hPct}
                    size="mini"
                    label={`7-day trend for ${token.name}`}
                  />
                </span>
              </td>
              <td className={styles["tdWatch"]}>
                <BookmarkButton mint={token.mint} symbol={token.symbol} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
