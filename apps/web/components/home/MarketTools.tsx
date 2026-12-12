"use client";

import { useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Explore.module.css";

export type ExploreSort = "mcap" | "volume" | "gainers" | "losers" | "price" | "name";

export const SORT_OPTIONS: readonly { readonly id: ExploreSort; readonly label: string }[] = [
  { id: "mcap", label: "Market cap" },
  { id: "volume", label: "24h volume" },
  { id: "gainers", label: "Top gainers" },
  { id: "losers", label: "Top losers" },
  { id: "price", label: "Price" },
  { id: "name", label: "Name" },
];

export interface MarketSearchProps {
  readonly query: string;
  readonly onQuery: (next: string) => void;
}

/**
 * Collapsible circular search icon button that smoothly expands into a pill search field
 * and collapses back on close, Escape, outside click, or blur when empty.
 */
export function MarketSearch({ query, onQuery }: MarketSearchProps) {
  const [open, setOpen] = useState(query !== "");
  const rootRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"input" | "button" | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;

  useEffect(() => {
    if (query !== "") setOpen(true);
  }, [query]);

  useEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (open && next === "input") inputRef.current?.focus();
    if (!open && next === "button") openerRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (queryRef.current.trim() !== "") return;
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const collapse = () => {
    onQuery("");
    focusNext.current = "button";
    setOpen(false);
  };

  return (
    <search
      ref={rootRef}
      className={cx(styles["searchBox"], open && styles["searchBoxOpen"])}
      aria-label="Markets"
      onBlur={(event) => {
        if (
          query.trim() === "" &&
          !event.currentTarget.contains(event.relatedTarget as Node | null)
        ) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={openerRef}
        type="button"
        className={cx(styles["toolBtn"], styles["searchOpener"])}
        aria-label="Search markets"
        aria-expanded={open}
        tabIndex={open ? -1 : 0}
        onClick={() => {
          if (open) {
            inputRef.current?.focus();
            return;
          }
          focusNext.current = "input";
          setOpen(true);
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="6.5" />
          <path d="M16 16l4 4" />
        </svg>
      </button>

      <input
        ref={inputRef}
        type="search"
        className={styles["searchInput"]}
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        placeholder="Name, symbol or mint"
        aria-label="Search markets"
        autoComplete="off"
        spellCheck={false}
        tabIndex={open ? 0 : -1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            collapse();
          }
        }}
      />

      <button
        type="button"
        className={styles["searchClose"]}
        aria-label="Close search"
        tabIndex={open ? 0 : -1}
        onClick={collapse}
      >
        <svg
          width="13"
          height="13"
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
    </search>
  );
}

export interface SortMenuProps {
  readonly sort: ExploreSort;
  readonly onSort: (next: ExploreSort) => void;
}

/** Circular sort icon button opening a floating popover menu with active checkmark. */
export function SortMenu({ sort, onSort }: SortMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = SORT_OPTIONS.find((opt) => opt.id === sort) ?? SORT_OPTIONS[0];
  const isCustom = sort !== SORT_OPTIONS[0]?.id;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={styles["sortWrap"]}>
      <button
        ref={triggerRef}
        type="button"
        className={cx(styles["toolBtn"], isCustom && styles["toolBtnActive"])}
        aria-label={`Sort: ${current?.label ?? "Market cap"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
          <circle cx="15" cy="8" r="2" />
          <circle cx="9" cy="16" r="2" />
        </svg>
      </button>

      {open ? (
        <div className={styles["sortMenu"]} role="menu" aria-label="Sort markets by">
          {SORT_OPTIONS.map((opt) => {
            const active = opt.id === sort;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={cx(styles["sortItem"], active && styles["sortItemActive"])}
                onClick={() => {
                  onSort(opt.id);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <span>{opt.label}</span>
                {active ? (
                  <svg
                    className={styles["sortTick"]}
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
