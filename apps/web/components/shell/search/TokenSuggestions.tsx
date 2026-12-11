"use client";

import Link from "next/link";
import { formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import { ProviderLogo } from "../../ui/ProviderLogo";
import { TokenLogo } from "../../ui/TokenLogo";
import { ChangeBadge } from "../../visuals/Change";
import styles from "./Search.module.css";
import type { SearchResultItem } from "./search-index";

export interface SearchResultRowProps {
  readonly item: SearchResultItem;
  readonly active: boolean;
  readonly onSelect: () => void;
  readonly onHover: (id: string) => void;
}

/** Single selectable option row inside the GlobalSearch listbox. */
export function SearchResultRow({ item, active, onSelect, onHover }: SearchResultRowProps) {
  return (
    <Link
      id={item.id}
      href={item.href}
      role="option"
      aria-selected={active}
      className={cx(styles["row"], active && styles["rowActive"])}
      prefetch={false}
      onMouseEnter={() => onHover(item.id)}
      onClick={onSelect}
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

      <span className={styles["rowBody"]}>
        <span className={styles["primary"]}>{item.label}</span>
        <span className={item.kind === "wallet" ? styles["mono"] : styles["secondary"]}>
          {item.sublabel}
        </span>
      </span>

      <span className={styles["rightMeta"]}>
        {item.token && typeof item.token.priceUsd === "number" ? (
          <>
            <span className={styles["price"]}>{formatUsd(item.token.priceUsd)}</span>
            <ChangeBadge value={item.token.change24hPct} variant="arrow" />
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
  readonly onSelect: () => void;
  readonly onHover: (id: string) => void;
  readonly heading?: string;
}

/** Instant token suggestions group shown when the search field is focused or matching tokens. */
export function TokenSuggestions({
  items,
  activeId,
  onSelect,
  onHover,
  heading = "Popular tokens",
}: TokenSuggestionsProps) {
  if (items.length === 0) return null;
  return (
    <div className={styles["group"]}>
      <div className={styles["groupLabel"]}>{heading}</div>
      {items.map((item) => (
        <SearchResultRow
          key={item.id}
          item={item}
          active={item.id === activeId}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
    </div>
  );
}
