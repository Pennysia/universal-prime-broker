"use client";

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import styles from "./Explore.module.css";

export type ExploreSort = "mcap" | "volume" | "gainers" | "losers" | "price" | "name";

export interface MenuOption<T extends string = string> {
  readonly id: T;
  readonly label: string;
}

export const SORT_OPTIONS: readonly MenuOption<ExploreSort>[] = [
  { id: "mcap", label: "Market cap" },
  { id: "volume", label: "24h volume" },
  { id: "gainers", label: "Top gainers" },
  { id: "losers", label: "Top losers" },
  { id: "price", label: "Price" },
  { id: "name", label: "Name" },
];

function Icon(p: {
  readonly size?: number;
  readonly strokeWidth?: number;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const s = p.size ?? 20;
  return (
    <svg
      className={p.className}
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={p.strokeWidth ?? 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {p.children}
    </svg>
  );
}

interface PopoverMenuProps<T extends string> {
  readonly options: readonly MenuOption<T>[];
  readonly value: T;
  readonly onSelect: (next: T) => void;
  readonly wrapClass?: string | undefined;
  readonly btnClass?: string | undefined;
  readonly menuClass?: string | undefined;
  readonly triggerLabel: string;
  readonly menuLabel: string;
  readonly renderTrigger: (open: boolean) => ReactNode;
}

function PopoverMenu<T extends string>(p: PopoverMenuProps<T>) {
  const { open, setOpen, toggle, ref: rootRef, hoverProps } = usePopover({ hover: true });
  const presence = usePresence(open);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <div ref={rootRef} className={p.wrapClass} {...hoverProps}>
      <button
        ref={triggerRef}
        type="button"
        className={p.btnClass}
        aria-label={p.triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        {p.renderTrigger(open)}
      </button>

      {presence.mounted ? (
        <div
          className={cx(styles["sortMenu"], p.menuClass)}
          role="menu"
          aria-label={p.menuLabel}
          data-dropdown="down"
          data-state={presence.state}
        >
          {p.options.map((opt) => {
            const active = opt.id === p.value;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={cx(styles["sortItem"], active && styles["sortItemActive"])}
                onClick={() => {
                  p.onSelect(opt.id);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <span>{opt.label}</span>
                {active ? (
                  <Icon size={15} strokeWidth={2.2} className={styles["sortTick"]}>
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </Icon>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export interface CategoryMenuProps<T extends string> {
  readonly options: readonly MenuOption<T>[];
  readonly value: T;
  readonly onChange: (next: T) => void;
}

/** Mobile-only compact category dropdown anchored on the left of the Markets toolbar. */
export function CategoryMenu<T extends string>({ options, value, onChange }: CategoryMenuProps<T>) {
  const current = options.find((opt) => opt.id === value) ?? options[0];
  return (
    <PopoverMenu
      options={options}
      value={value}
      onSelect={onChange}
      wrapClass={styles["catWrap"]}
      btnClass={styles["catBtn"]}
      menuClass={styles["catMenu"]}
      triggerLabel="Filter category"
      menuLabel="Filter category"
      renderTrigger={(open) => (
        <>
          <span>{current?.label ?? "All"}</span>
          <Icon
            size={14}
            strokeWidth={2}
            className={cx(styles["catChevron"], open && styles["catChevronOpen"])}
          >
            <path d="M6 9l6 6 6-6" />
          </Icon>
        </>
      )}
    />
  );
}

export interface MarketSearchProps {
  readonly query: string;
  readonly onQuery: (next: string) => void;
  readonly placeholder?: string;
  readonly ariaLabel?: string;
  readonly regionLabel?: string;
}

/** Collapsible circular search icon button expanding cleanly into a pill search field. */
export function MarketSearch({
  query,
  onQuery,
  placeholder = "Name, symbol or mint",
  ariaLabel = "Search markets",
  regionLabel = "Markets",
}: MarketSearchProps) {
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
    const onDown = (e: PointerEvent) => {
      if (queryRef.current.trim() !== "") return;
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const collapse = () => {
    onQuery("");
    focusNext.current = "button";
    setOpen(false);
  };

  return (
    <div className={styles["searchSlot"]} data-search-slot="" data-open={open ? "true" : "false"}>
      <search
        ref={rootRef}
        className={cx(styles["searchBox"], open && styles["searchBoxOpen"])}
        aria-label={regionLabel}
        onBlur={(e) => {
          if (query.trim() === "" && !e.currentTarget.contains(e.relatedTarget as Node | null))
            setOpen(false);
        }}
      >
        <button
          ref={openerRef}
          type="button"
          className={cx(styles["toolBtn"], styles["searchOpener"])}
          aria-label={ariaLabel}
          aria-expanded={open}
          tabIndex={open ? -1 : 0}
          onClick={() => {
            if (open) return inputRef.current?.focus();
            focusNext.current = "input";
            setOpen(true);
          }}
        >
          <Icon>
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4 4" />
          </Icon>
        </button>

        <input
          ref={inputRef}
          type="search"
          className={styles["searchInput"]}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoComplete="off"
          spellCheck={false}
          tabIndex={open ? 0 : -1}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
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
          <Icon size={13} strokeWidth={2.2}>
            <path d="M6 6l12 12M18 6L6 18" />
          </Icon>
        </button>
      </search>
    </div>
  );
}

export interface SortMenuProps {
  readonly sort: ExploreSort;
  readonly onSort: (next: ExploreSort) => void;
}

/** Circular sort icon button opening a floating popover menu with active checkmark. */
export function SortMenu({ sort, onSort }: SortMenuProps) {
  const current = SORT_OPTIONS.find((opt) => opt.id === sort) ?? SORT_OPTIONS[0];
  const isCustom = sort !== SORT_OPTIONS[0]?.id;
  return (
    <PopoverMenu
      options={SORT_OPTIONS}
      value={sort}
      onSelect={onSort}
      wrapClass={styles["sortWrap"]}
      btnClass={cx(styles["toolBtn"], isCustom && styles["toolBtnActive"])}
      triggerLabel={`Sort: ${current?.label ?? "Market cap"}`}
      menuLabel="Sort markets by"
      renderTrigger={() => (
        <Icon>
          <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
          <circle cx="15" cy="8" r="2" />
          <circle cx="9" cy="16" r="2" />
        </Icon>
      )}
    />
  );
}
