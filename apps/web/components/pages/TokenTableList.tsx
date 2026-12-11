"use client";

import Link from "next/link";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import styles from "./pages.module.css";
import { StarButton } from "./TokenCard";

export type ViewMode = "grid" | "list";

/** Segmented Grid / List switcher matching homepage Explore. */
export function LayoutToggle({
  value,
  onChange,
}: {
  readonly value: ViewMode;
  readonly onChange: (next: ViewMode) => void;
}) {
  return (
    <fieldset className={styles["segmented"]} aria-label="Layout">
      <button
        type="button"
        className={cx(styles["segBtn"], value === "grid" && styles["segBtnActive"])}
        aria-pressed={value === "grid"}
        aria-label="Card grid"
        onClick={() => onChange("grid")}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="2" y="2" width="5" height="5" rx="1" />
          <rect x="9" y="2" width="5" height="5" rx="1" />
          <rect x="2" y="9" width="5" height="5" rx="1" />
          <rect x="9" y="9" width="5" height="5" rx="1" />
        </svg>
      </button>
      <button
        type="button"
        className={cx(styles["segBtn"], value === "list" && styles["segBtnActive"])}
        aria-pressed={value === "list"}
        aria-label="Table list"
        onClick={() => onChange("list")}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
        </svg>
      </button>
    </fieldset>
  );
}

/** Shared hairline token list table used by Category and Watchlist pages. */
export function TokenTableList({
  tokens,
  isSaved,
  onToggleBookmark,
  show7d = true,
}: {
  readonly tokens: readonly EnrichedToken[];
  readonly isSaved: (mint: string) => boolean;
  readonly onToggleBookmark: (mint: string) => void;
  readonly show7d?: boolean;
}) {
  return (
    <div className={styles["tableWrap"]}>
      <table className={styles["table"]}>
        <thead>
          <tr>
            <th scope="col">Token</th>
            <th scope="col" className={styles["num"]}>
              Price
            </th>
            <th scope="col" className={styles["num"]}>
              24h
            </th>
            {show7d ? (
              <th scope="col" className={styles["num"]}>
                7d
              </th>
            ) : null}
            <th scope="col" className={styles["num"]}>
              24h Volume
            </th>
            <th scope="col" className={styles["num"]}>
              Market Cap
            </th>
            <th scope="col" className={styles["num"]}>
              Trend
            </th>
            <th scope="col" className={styles["num"]}>
              Watch
            </th>
          </tr>
        </thead>
        <tbody>
          {tokens.map((token) => (
            <tr key={token.mint}>
              <td>
                <Link href={tokenPath(token.symbol)} className={styles["tokenCell"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={32}
                  />
                  <span className={styles["tokenCellText"]}>
                    <span className={styles["tokenName"]}>{token.symbol}</span>
                    <span className={styles["tokenSub"]}>{token.name}</span>
                  </span>
                </Link>
              </td>
              <td className={cx(styles["num"], styles["priceCell"])}>
                {formatUsd(token.priceUsd)}
              </td>
              <td className={styles["num"]}>
                <ChangeBadge value={token.change24hPct} variant="arrow" />
              </td>
              {show7d ? (
                <td className={styles["num"]}>
                  <ChangeBadge value={token.change7dPct} variant="arrow" />
                </td>
              ) : null}
              <td className={styles["num"]}>{formatCompact(token.volume24hUsd)}</td>
              <td className={styles["num"]}>{formatCompact(token.marketCapUsd)}</td>
              <td className={cx(styles["num"], styles["sparkCell"])}>
                <DotSpark
                  values={token.sparkline24h ?? token.sparkline7d}
                  change={token.change24hPct}
                  size="mini"
                  label={`${token.symbol} 24h trend`}
                />
              </td>
              <td className={styles["num"]}>
                <StarButton
                  symbol={token.symbol}
                  saved={isSaved(token.mint)}
                  onToggle={() => onToggleBookmark(token.mint)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
