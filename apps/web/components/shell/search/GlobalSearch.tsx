"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useRouter } from "next/navigation";
import { type KeyboardEvent as ReactKeyboardEvent, useId, useMemo, useRef, useState } from "react";
import { PROVIDER_PROFILES, type ProviderProfile } from "../../../lib/providers/catalog";
import { usePopover } from "../../../lib/trade/use-popover";
import styles from "./Search.module.css";
import { SearchShortcut } from "./SearchShortcut";
import { type SearchableToken, searchCatalog } from "./search-index";
import { SearchResultRow, TokenSuggestions } from "./TokenSuggestions";

export interface GlobalSearchProps {
  readonly tokens?: readonly SearchableToken[];
  readonly providers?: readonly ProviderProfile[];
  readonly placeholder?: string;
  readonly initialOpen?: boolean;
  readonly initialQuery?: string;
}

export interface GlobalSearchViewProps extends GlobalSearchProps {
  readonly onNavigate?: (href: string) => void;
}

/**
 * Pure presentational global search pill + listbox: `/` shortcut badge, instant token suggestions
 * on focus, arrow-key navigation across tokens/categories/providers/routes, and Escape to dismiss.
 */
export function GlobalSearchView({
  tokens = REVIEWED_TOKENS,
  providers = PROVIDER_PROFILES,
  placeholder = "Search tokens",
  initialOpen = false,
  initialQuery = "",
  onNavigate,
}: GlobalSearchViewProps) {
  const reactId = useId();
  const inputId = `global-search-${reactId}`;
  const listboxId = `global-search-list-${reactId}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const { open, setOpen, ref } = usePopover();
  const [query, setQuery] = useState(initialQuery);
  const [activeIndex, setActiveIndex] = useState(-1);

  const isOpen = open || initialOpen;

  const result = useMemo(() => searchCatalog(query, tokens, providers), [query, tokens, providers]);

  const boundedIndex =
    result.items.length === 0 ? -1 : activeIndex >= result.items.length ? 0 : activeIndex;
  const activeItem = boundedIndex >= 0 ? (result.items[boundedIndex] ?? null) : null;

  const close = () => {
    setOpen(false);
    setActiveIndex(-1);
  };

  const resetAndClose = () => {
    setQuery("");
    close();
  };

  const onHoverItem = (id: string) => {
    const idx = result.items.findIndex((item) => item.id === id);
    if (idx >= 0) setActiveIndex(idx);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      inputRef.current?.blur();
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      if (result.items.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % result.items.length);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (result.items.length === 0) return;
      setActiveIndex((prev) => (prev <= 0 ? result.items.length - 1 : prev - 1));
      return;
    }

    if (event.key === "Enter") {
      const target = activeItem ?? result.items[0] ?? null;
      if (target === null) return;
      event.preventDefault();
      resetAndClose();
      onNavigate?.(target.href);
    }
  };

  return (
    <div className={styles["wrap"]} ref={ref}>
      <label className={styles["pill"]} htmlFor={inputId}>
        <svg
          className={styles["icon"]}
          width="18"
          height="18"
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
        <span className={styles["srOnly"]}>Global search</span>
        <input
          id={inputId}
          ref={inputRef}
          type="search"
          role="combobox"
          className={styles["input"]}
          value={query}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={isOpen && activeItem ? activeItem.id : undefined}
          aria-keyshortcuts="/ Control+K Meta+K"
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value.slice(0, 64));
            setActiveIndex(0);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
        />
        {query !== "" ? (
          <button
            type="button"
            className={styles["clearBtn"]}
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              setActiveIndex(-1);
              inputRef.current?.focus();
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6L6 18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        ) : (
          <SearchShortcut inputId={inputId} onActivate={() => setOpen(true)} />
        )}
      </label>

      {isOpen ? (
        <div
          id={listboxId}
          className={styles["panel"]}
          role="listbox"
          aria-label="Search suggestions"
        >
          {result.walletAction ? (
            <div className={styles["group"]}>
              <div className={styles["groupLabel"]}>Wallet</div>
              <SearchResultRow
                item={result.walletAction}
                active={activeItem?.id === result.walletAction.id}
                onSelect={resetAndClose}
                onHover={onHoverItem}
              />
            </div>
          ) : null}

          <TokenSuggestions
            items={result.tokens}
            activeId={activeItem?.id ?? null}
            onSelect={resetAndClose}
            onHover={onHoverItem}
            heading={result.isEmptyQuery ? "Popular tokens" : "Tokens"}
          />

          {result.categories.length > 0 ? (
            <div className={styles["group"]}>
              <div className={styles["groupLabel"]}>Categories</div>
              {result.categories.map((item) => (
                <SearchResultRow
                  key={item.id}
                  item={item}
                  active={activeItem?.id === item.id}
                  onSelect={resetAndClose}
                  onHover={onHoverItem}
                />
              ))}
            </div>
          ) : null}

          {result.providers.length > 0 ? (
            <div className={styles["group"]}>
              <div className={styles["groupLabel"]}>Providers</div>
              {result.providers.map((item) => (
                <SearchResultRow
                  key={item.id}
                  item={item}
                  active={activeItem?.id === item.id}
                  onSelect={resetAndClose}
                  onHover={onHoverItem}
                />
              ))}
            </div>
          ) : null}

          {result.routes.length > 0 ? (
            <div className={styles["group"]}>
              <div className={styles["groupLabel"]}>
                {result.isEmptyQuery ? "Quick jump" : "Pages"}
              </div>
              {result.routes.map((item) => (
                <SearchResultRow
                  key={item.id}
                  item={item}
                  active={activeItem?.id === item.id}
                  onSelect={resetAndClose}
                  onHover={onHoverItem}
                />
              ))}
            </div>
          ) : null}

          {result.items.length === 0 ? (
            <p className={styles["empty"]}>
              No tokens, categories, providers, or routes match &ldquo;{result.query}&rdquo;.
            </p>
          ) : null}

          <div className={styles["foot"]} aria-hidden="true">
            <span className={styles["footHints"]}>
              <span>
                <kbd className={styles["footKbd"]}>↵</kbd> to open
              </span>
              <span>
                <kbd className={styles["footKbd"]}>esc</kbd> to close
              </span>
            </span>
            <span className={styles["footEnd"]}>{result.items.length} results</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** App Router connected GlobalSearch pill pushing selected destinations via Next navigation. */
export function GlobalSearch(props: GlobalSearchProps) {
  const router = useRouter();
  return <GlobalSearchView {...props} onNavigate={(href) => router.push(href)} />;
}
