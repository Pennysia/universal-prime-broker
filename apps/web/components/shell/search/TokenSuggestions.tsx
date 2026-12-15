"use client";

import Link from "next/link";
import { formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import { ProviderLogo } from "../../ui/ProviderLogo";
import { TokenLogo } from "../../ui/TokenLogo";
import { ChangeBadge } from "../../visuals/Change";
import styles from "./Search.module.css";
import type { SearchResultItem } from "./search-index";

/** Abbreviates a Solana mint address as `xxxx…xxxx` for compact row metadata. */
export function shortMint(mint: string): string {
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

export interface SearchResultRowProps {
  readonly item: SearchResultItem;
  readonly active: boolean;
  readonly verifiedMints?: ReadonlySet<string>;
  readonly onSelect: (item: SearchResultItem) => void;
  readonly onHover: (id: string) => void;
}

/** Single selectable option row inside the search results listbox. */
export function SearchResultRow({
  item,
  active,
  verifiedMints,
  onSelect,
  onHover,
}: SearchResultRowProps) {
  const targetMint = item.token?.mint ?? item.pool?.baseTokenMint ?? null;
  const isVerified = targetMint !== null && verifiedMints?.has(targetMint) === true;

  return (
    <Link
      id={item.id}
      href={item.href}
      role="option"
      aria-selected={active}
      className={cx(styles["opt"], active && styles["optOn"])}
      prefetch={false}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={() => onHover(item.id)}
      onClick={() => onSelect(item)}
    >
      {item.token ? (
        <TokenLogo
          url={item.token.logoUrl}
          mint={item.token.mint}
          symbol={item.token.symbol}
          size={32}
        />
      ) : item.provider ? (
        <ProviderLogo provider={item.provider.id} label={item.provider.name} size={32} />
      ) : null}

      <span className={styles["rowId"]}>
        <span className={styles["nameRow"]}>
          <span className={styles["optName"]}>{item.label}</span>
          {item.token ? (
            <span className={styles["pills"]}>
              <span
                className={cx(
                  styles["tierPill"],
                  item.token.tier === "ecosystem"
                    ? styles["tierEcosystem"]
                    : styles["tierReviewed"],
                )}
              >
                {item.token.tier === "ecosystem" ? "Ecosystem" : "Reviewed"}
              </span>
              {isVerified ? (
                <span className={cx(styles["tierPill"], styles["tierVerified"])}>CG Verified</span>
              ) : null}
              {item.token.maxPerpLeverage != null ? (
                <span className={styles["leverageNote"]}>{item.token.maxPerpLeverage}x</span>
              ) : null}
            </span>
          ) : item.pool ? (
            <span className={styles["pills"]}>
              <span className={cx(styles["tierPill"], styles["tierEcosystem"])}>Solana Pool</span>
              {isVerified ? (
                <span className={cx(styles["tierPill"], styles["tierVerified"])}>CG Verified</span>
              ) : null}
            </span>
          ) : null}
        </span>
        {item.token ? (
          <span className={styles["rowSub"]}>
            {item.token.symbol} <span className={styles["mono"]}>{shortMint(item.token.mint)}</span>
          </span>
        ) : item.pool ? (
          <span className={styles["rowSub"]}>
            {item.sublabel}{" "}
            <span className={styles["mono"]}>{shortMint(item.pool.baseTokenMint)}</span>
          </span>
        ) : (
          <span
            className={
              item.kind === "wallet" || item.badge === "Mint" ? styles["mono"] : styles["rowSub"]
            }
          >
            {item.sublabel}
          </span>
        )}
      </span>

      <span className={styles["rowPx"]}>
        {item.token ? (
          <>
            <span className={styles["price"]}>{formatUsd(item.token.priceUsd ?? null)}</span>
            <span className={styles["changeSub"]}>
              <ChangeBadge value={item.token.change24hPct ?? null} variant="arrow" />
            </span>
          </>
        ) : item.pool ? (
          <>
            <span className={styles["price"]}>{formatUsd(item.pool.priceUsd)}</span>
            <span className={styles["changeSub"]}>
              <ChangeBadge value={item.pool.change24hPct} variant="arrow" />
            </span>
          </>
        ) : (
          <span className={styles["tag"]}>{item.badge}</span>
        )}
      </span>
    </Link>
  );
}

export interface TokenSuggestionsProps {
  readonly items: readonly SearchResultItem[];
  readonly activeId: string | null;
  readonly verifiedMints?: ReadonlySet<string>;
  readonly onSelect: (item: SearchResultItem) => void;
  readonly onHover: (id: string) => void;
  readonly heading?: string;
}

/** Token matches group inside the search results dropdown. */
export function TokenSuggestions({
  items,
  activeId,
  verifiedMints,
  onSelect,
  onHover,
  heading = "Tokens",
}: TokenSuggestionsProps) {
  if (items.length === 0) return null;
  return (
    <div className={styles["sec"]}>
      <p className={styles["secTitle"]}>{heading}</p>
      <div className={styles["list"]}>
        {items.map((item) => (
          <SearchResultRow
            key={item.id}
            item={item}
            active={item.id === activeId}
            {...(verifiedMints ? { verifiedMints } : {})}
            onSelect={onSelect}
            onHover={onHover}
          />
        ))}
      </div>
    </div>
  );
}
