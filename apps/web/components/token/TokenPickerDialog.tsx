"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import { formatAmount } from "@upb/core/format";
import type { TokenInfo } from "@upb/core/model/amount";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  formatUsd,
  TOKEN_CATEGORIES,
  type TokenCategory,
  type TokenMarketData,
  tokenCategory,
} from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { balanceForMint } from "./amount-math";
import styles from "./TokenPickerDialog.module.css";

type FilterCategory = "all" | "held" | TokenCategory;

export interface TokenPickerDialogProps {
  readonly label: string;
  readonly value: TokenInfo;
  readonly options: readonly TokenInfo[];
  readonly balances: WalletBalances | null;
  readonly marketByMint: ReadonlyMap<string, TokenMarketData>;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly onPick: (token: TokenInfo) => void;
}

/** Filters reviewed tokens by category and search query (symbol, name, or mint). */
export function filterPickerTokens(
  options: readonly TokenInfo[],
  query: string,
  category: FilterCategory,
  heldMints: ReadonlySet<string>,
): TokenInfo[] {
  const q = query.trim().toLowerCase();
  return options.filter((token) => {
    if (category === "held" && !heldMints.has(token.mint)) return false;
    if (category !== "all" && category !== "held" && tokenCategory(token.symbol) !== category) {
      return false;
    }
    if (q === "") return true;
    return (
      token.symbol.toLowerCase().includes(q) ||
      token.name.toLowerCase().includes(q) ||
      token.mint.toLowerCase().includes(q)
    );
  });
}

function categoryLabel(cat: FilterCategory): string {
  if (cat === "all") return "All";
  if (cat === "held") return "In wallet";
  return TOKEN_CATEGORIES.find((item) => item.id === cat)?.label ?? cat;
}

/**
 * Native <dialog> token picker triggered by a logo + symbol chip: closes on Escape or backdrop
 * click, searches reviewed tokens instantly, and displays wallet balances or live USD prices.
 */
export function TokenPickerDialog({
  label,
  value,
  options,
  balances,
  marketByMint,
  disabled = false,
  compact = false,
  onPick,
}: TokenPickerDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<FilterCategory>("all");
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);

  useEffect(() => setPortalHost(document.body), []);
  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  const heldMints = useMemo(() => {
    const held = new Set<string>();
    if (balances === null) return held;
    for (const token of options) {
      const raw = balanceForMint(balances, token.mint);
      if (raw !== null && raw > 0n) held.add(token.mint);
    }
    return held;
  }, [balances, options]);

  const categories = useMemo<FilterCategory[]>(() => {
    const present = TOKEN_CATEGORIES.filter((cat) =>
      options.some((t) => tokenCategory(t.symbol) === cat.id),
    ).map((cat) => cat.id);
    return ["all", ...(heldMints.size > 0 ? (["held"] as const) : []), ...present];
  }, [options, heldMints]);

  const filtered = useMemo(
    () => filterPickerTokens(options, query, category, heldMints),
    [options, query, category, heldMints],
  );

  const openDialog = () => {
    setQuery("");
    setCategory("all");
    setOpen(true);
    dialogRef.current?.showModal();
  };
  const closeDialog = () => {
    dialogRef.current?.close();
    setOpen(false);
  };
  const handlePick = (token: TokenInfo) => {
    closeDialog();
    if (token.mint !== value.mint) onPick(token);
  };

  return (
    <>
      <button
        type="button"
        className={cx(styles["trigger"], compact && styles["triggerCompact"])}
        aria-haspopup="dialog"
        aria-label={`${label}: ${value.symbol}`}
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openDialog();
        }}
      >
        <span className={styles["triggerLabel"]} aria-hidden="true">
          <TokenLogo url={value.logoUrl} mint={value.mint} symbol={value.symbol} size={22} />
          <span>{value.symbol}</span>
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={styles["caret"]}
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      {portalHost
        ? createPortal(
            // biome-ignore lint/a11y/useKeyWithClickEvents: native <dialog> closes on Escape; click handles backdrop dismiss.
            <dialog
              ref={dialogRef}
              className={styles["dialog"]}
              aria-label={label}
              onClose={() => setOpen(false)}
              onClick={(e) => {
                if (e.target === e.currentTarget) closeDialog();
              }}
            >
              {open ? (
                <div className={styles["body"]}>
                  <div className={styles["head"]}>
                    <h2 className={styles["title"]}>{label}</h2>
                    <button
                      type="button"
                      className={styles["close"]}
                      aria-label="Close"
                      onClick={closeDialog}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          d="M6 6l12 12M18 6L6 18"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                      </svg>
                    </button>
                  </div>

                  <label className={styles["search"]}>
                    <svg
                      width="16"
                      height="16"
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
                    <span className={styles["srOnly"]}>Search tokens</span>
                    <input
                      ref={searchRef}
                      type="search"
                      className={styles["searchInput"]}
                      value={query}
                      placeholder="Search name, symbol or address"
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => setQuery(e.target.value.slice(0, 64))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && filtered[0] !== undefined) {
                          e.preventDefault();
                          handlePick(filtered[0]);
                        }
                      }}
                    />
                  </label>

                  <fieldset className={styles["cats"]}>
                    <legend className={styles["srOnly"]}>Category</legend>
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        aria-pressed={category === cat}
                        className={cx(styles["catChip"], category === cat && styles["catChipOn"])}
                        onClick={() => setCategory(cat)}
                      >
                        {categoryLabel(cat)}
                      </button>
                    ))}
                  </fieldset>

                  {filtered.length === 0 ? (
                    <p className={styles["empty"]}>No reviewed token matches.</p>
                  ) : (
                    <ul className={styles["list"]}>
                      {filtered.map((token) => {
                        const raw = balanceForMint(balances, token.mint);
                        const bal =
                          raw !== null && raw > 0n ? formatAmount(raw, token.decimals) : null;
                        const priceUsd = marketByMint.get(token.mint)?.priceUsd ?? null;
                        const active = token.mint === value.mint;
                        return (
                          <li key={token.mint}>
                            <button
                              type="button"
                              className={cx(styles["row"], active && styles["rowOn"])}
                              aria-current={active ? "true" : undefined}
                              onClick={() => handlePick(token)}
                            >
                              <TokenLogo
                                url={token.logoUrl}
                                mint={token.mint}
                                symbol={token.symbol}
                                size={32}
                              />
                              <span className={styles["rowId"]}>
                                <span className={styles["rowName"]}>{token.name}</span>
                                <span className={styles["rowSym"]}>{token.symbol}</span>
                              </span>
                              <span className={styles["rowEnd"]}>
                                {bal !== null ? (
                                  <>
                                    <span className={styles["rowVal"]}>{bal}</span>
                                    <span className={styles["rowMeta"]}>in wallet</span>
                                  </>
                                ) : (
                                  <span className={styles["rowMeta"]}>{formatUsd(priceUsd)}</span>
                                )}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}
            </dialog>,
            portalHost,
          )
        : null}
    </>
  );
}
