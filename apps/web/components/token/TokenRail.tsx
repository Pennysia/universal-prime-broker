"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import Link from "next/link";
import { type FocusEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  formatUsd,
  TOKEN_CATEGORIES,
  type TokenMarketData,
  tokenCategory,
} from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { categoryMetaFor } from "./amount-math";
import styles from "./TokenRail.module.css";

export interface TokenRailProps {
  readonly tokens: readonly TokenInfo[];
  readonly currentMint: string;
  readonly marketByMint: ReadonlyMap<string, TokenMarketData>;
}

function SearchIcon() {
  return (
    <svg
      className={styles["searchIcon"]}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4 4" />
    </svg>
  );
}

/**
 * Compact token list underneath the BuyBox: a search icon leads horizontal category chips,
 * expanding smoothly into a search field on click and collapsing on close/Escape/blur,
 * above a scrollable 28px-logo list with live prices and 24h change pills.
 */
export function TokenRail({ tokens, currentMint, marketByMint }: TokenRailProps) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [category, setCategory] = useState<string>("all");

  const searchBtn = useRef<HTMLButtonElement | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const searchBox = useRef<HTMLDivElement | null>(null);
  const pressInRail = useRef(false);

  const closeSearch = (refocus = true) => {
    setSearching(false);
    setQuery("");
    if (refocus) requestAnimationFrame(() => searchBtn.current?.focus());
  };

  useEffect(() => {
    const onUp = () => {
      pressInRail.current = false;
    };
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onUp, true);
    return () => {
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onUp, true);
    };
  }, []);

  useEffect(() => {
    if (searching && document.activeElement !== searchInput.current) {
      searchInput.current?.focus();
    }
  }, [searching]);

  const onSearchBlur = (event: FocusEvent<HTMLElement>) => {
    const box = searchBox.current;
    if (!box || box.contains(event.relatedTarget as Node | null)) return;
    const finish = () => {
      if (!box.contains(document.activeElement)) closeSearch(false);
    };
    if (pressInRail.current) {
      document.addEventListener("pointerup", () => window.setTimeout(finish, 0), { once: true });
    } else {
      finish();
    }
  };

  const categories = useMemo(() => {
    const present = new Set(tokens.map((token) => tokenCategory(token.symbol)));
    return [
      { id: "all", label: "All" },
      ...TOKEN_CATEGORIES.filter((cat) => present.has(cat.id)).map((cat) => ({
        id: cat.slug,
        label: cat.label,
      })),
    ] as const;
  }, [tokens]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tokens.filter((token) => {
      if (category !== "all" && categoryMetaFor(token.symbol).slug !== category) return false;
      if (q === "") return true;
      return token.symbol.toLowerCase().includes(q) || token.name.toLowerCase().includes(q);
    });
  }, [tokens, query, category]);

  return (
    <nav
      className={styles["rail"]}
      aria-labelledby="related-tokens-heading"
      onPointerDown={() => {
        pressInRail.current = true;
      }}
    >
      <h2 id="related-tokens-heading" className={styles["railTitle"]}>
        Related tokens
      </h2>
      <div className={styles["head"]} data-search={searching ? "on" : "off"}>
        <button
          ref={searchBtn}
          type="button"
          className={cx(styles["cat"], styles["searchBtn"])}
          aria-label="Search tokens"
          aria-expanded={searching}
          onClick={() => setSearching(true)}
        >
          <SearchIcon />
        </button>

        <fieldset className={styles["cats"]}>
          <legend className={styles["srOnly"]}>Category</legend>
          {categories.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={cx(styles["cat"], category === chip.id && styles["catOn"])}
              aria-pressed={category === chip.id}
              onClick={() => setCategory(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </fieldset>

        <div className={styles["searchOverlay"]} ref={searchBox}>
          <SearchIcon />
          <input
            ref={searchInput}
            type="search"
            className={styles["searchInput"]}
            placeholder="Search tokens"
            aria-label="Search tokens"
            value={query}
            onBlur={onSearchBlur}
            onFocus={() => setSearching(true)}
            onChange={(e) => {
              setQuery(e.target.value.slice(0, 32));
              setSearching(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeSearch(true);
              }
            }}
          />
          <button
            type="button"
            className={styles["searchClose"]}
            aria-label="Close search"
            onBlur={onSearchBlur}
            onClick={() => closeSearch(true)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>

      <ul className={styles["list"]}>
        {visible.length === 0 ? (
          <li className={styles["empty"]}>No token matches.</li>
        ) : (
          visible.map((item) => {
            const active = item.mint === currentMint;
            const market = marketByMint.get(item.mint);
            return (
              <li key={item.mint}>
                <Link
                  href={tokenPath(item.symbol)}
                  className={cx(styles["row"], active && styles["rowOn"])}
                  aria-current={active ? "page" : undefined}
                >
                  <span className={styles["logoWrap"]}>
                    <TokenLogo url={item.logoUrl} mint={item.mint} symbol={item.symbol} size={32} />
                  </span>
                  <span className={styles["text"]}>
                    <span className={styles["sym"]}>{item.symbol}</span>
                    <span className={styles["name"]}>{item.name}</span>
                  </span>
                  <span className={styles["nums"]}>
                    <data className={styles["price"]} value={market?.priceUsd ?? ""}>
                      {formatUsd(market?.priceUsd ?? null)}
                    </data>
                    <ChangeBadge value={market?.change24hPct ?? null} variant="pill" />
                  </span>
                </Link>
              </li>
            );
          })
        )}
      </ul>
    </nav>
  );
}
