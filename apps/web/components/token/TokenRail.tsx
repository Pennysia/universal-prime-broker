"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatUsd, type TokenMarketData } from "../../lib/market/catalog";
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

/**
 * Compact vertical rail of reviewed tokens underneath the BuyBox: category filter chips,
 * quick filter input, 28px logos, live USD prices, compact 24h change pills, and active state.
 */
export function TokenRail({ tokens, currentMint, marketByMint }: TokenRailProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");

  const categories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const token of tokens) {
      const meta = categoryMetaFor(token.symbol);
      if (!seen.has(meta.slug)) seen.set(meta.slug, meta.label);
    }
    return [
      { id: "all", label: "All" },
      ...Array.from(seen, ([id, label]) => ({ id, label })),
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
    <aside className={styles["rail"]} aria-labelledby="token-rail-heading">
      <div className={styles["head"]}>
        <div className={styles["titleRow"]}>
          <h2 id="token-rail-heading" className={styles["title"]}>
            Reviewed tokens
          </h2>
          <span className={styles["count"]}>{tokens.length}</span>
        </div>

        <fieldset className={styles["cats"]}>
          <legend className={styles["srOnly"]}>Filter by category</legend>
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

        <label className={styles["search"]}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span className={styles["srOnly"]}>Filter reviewed tokens</span>
          <input
            type="search"
            className={styles["searchInput"]}
            placeholder="Search tokens"
            value={query}
            onChange={(e) => setQuery(e.target.value.slice(0, 32))}
          />
        </label>
      </div>

      <ul className={styles["list"]}>
        {visible.length === 0 ? (
          <li className={styles["empty"]}>No matching token.</li>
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
                  <TokenLogo url={item.logoUrl} mint={item.mint} symbol={item.symbol} size={24} />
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
    </aside>
  );
}
