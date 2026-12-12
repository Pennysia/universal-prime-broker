import Link from "next/link";
import { type EnrichedToken, formatCompact, formatCompactCount } from "../../../lib/market/catalog";
import { TokenLogo } from "../../ui/TokenLogo";
import styles from "./Search.module.css";
import { formatSearchNewPrice, resolveNewTokenHref, type SearchNewToken } from "./search-feeds";

export interface SearchNewCardProps {
  readonly token: SearchNewToken;
  readonly reviewedByMint: ReadonlyMap<string, EnrichedToken>;
  readonly onPick: () => void;
}

/** Compact new-pool token card inside the search dropdown horizontal strip. */
export function SearchNewCard({ token, reviewedByMint, onPick }: SearchNewCardProps) {
  const reviewed = reviewedByMint.get(token.mint);
  const href = resolveNewTokenHref(token, reviewedByMint);
  const logoUrl = reviewed?.logoUrl ?? token.logoUrl;

  return (
    <div className={styles["newCardWrap"]}>
      <Link href={href} className={styles["newCard"]} prefetch={false} onClick={onPick}>
        <span className={styles["newHead"]}>
          <TokenLogo url={logoUrl} mint={token.mint} symbol={token.symbol} size={40} />
          <span className={styles["newId"]}>
            <span className={styles["newName"]}>{token.name}</span>
            <span className={styles["newSym"]}>{token.symbol}</span>
          </span>
        </span>

        <span className={styles["newPriceRow"]}>
          <span className={styles["newPrice"]}>{formatSearchNewPrice(token.priceUsd)}</span>
        </span>

        <span className={styles["newMeta"]}>
          <span className={styles["newStat"]}>
            <svg
              className={styles["newIco"]}
              width="13"
              height="12"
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
          <span className={styles["newSep"]} aria-hidden="true" />
          <span className={styles["newStat"]}>
            <svg
              className={styles["newIco"]}
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 2.7 6.3 10a7 7 0 1 0 11.4 0L12 2.7z" />
            </svg>
            {formatCompact(token.liquidityUsd)}
            <span className={styles["srOnly"]}> liquidity</span>
          </span>
        </span>

        <span className={styles["newFoot"]}>
          <span className={styles["newBadge"]}>{token.dex ?? "New pool"}</span>
          {token.volume24hUsd !== null ? (
            <span className={styles["newVol"]}>{formatCompact(token.volume24hUsd)} vol</span>
          ) : null}
        </span>
      </Link>
    </div>
  );
}
