"use client";

import { type KeyboardEvent as ReactKeyboardEvent, type RefObject, useEffect } from "react";
import styles from "./Search.module.css";
import { OPEN_SEARCH_EVENT, SearchShortcut } from "./SearchShortcut";

export interface SearchInputBarProps {
  readonly inputId: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly query: string;
  readonly placeholder: string;
  readonly open: boolean;
  readonly controlsId: string;
  readonly activeDescendant: string | undefined;
  readonly onOpen: () => void;
  readonly onOpenMobile: () => void;
  readonly onClose: () => void;
  readonly onChangeQuery: (value: string) => void;
  readonly onClearQuery: () => void;
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
}

function MagnifierIcon({ size, className }: { size: number; className?: string | undefined }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

/** Desktop pill input + mobile compact search icon trigger & full-screen modal cancel button. */
export function SearchInputBar({
  inputId,
  inputRef,
  query,
  placeholder,
  open,
  controlsId,
  activeDescendant,
  onOpen,
  onOpenMobile,
  onClose,
  onChangeQuery,
  onClearQuery,
  onKeyDown,
}: SearchInputBarProps) {
  useEffect(() => {
    const onExternalOpen = () => {
      const compact = window.matchMedia("(max-width: 1279px)").matches;
      if (compact) {
        onOpenMobile();
      } else {
        onOpen();
        window.requestAnimationFrame(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        });
      }
    };
    window.addEventListener(OPEN_SEARCH_EVENT, onExternalOpen);
    return () => window.removeEventListener(OPEN_SEARCH_EVENT, onExternalOpen);
  }, [inputRef, onOpen, onOpenMobile]);

  return (
    <>
      <button
        type="button"
        className={styles["mobileTrigger"]}
        aria-label="Search tokens"
        aria-expanded={open}
        aria-controls={controlsId}
        onClick={onOpenMobile}
      >
        <MagnifierIcon size={22} />
      </button>

      <div className={styles["searchHead"]}>
        <label className={styles["pill"]} htmlFor={inputId}>
          <MagnifierIcon size={22} className={styles["icon"]} />
          <span className={styles["srOnly"]}>Search tokens</span>
          <input
            id={inputId}
            ref={inputRef}
            name="q"
            type="search"
            role="combobox"
            className={styles["input"]}
            value={query}
            placeholder={placeholder}
            maxLength={64}
            autoComplete="off"
            spellCheck={false}
            aria-expanded={open}
            aria-controls={controlsId}
            aria-autocomplete="list"
            aria-activedescendant={activeDescendant}
            aria-keyshortcuts="/ Control+K Meta+K"
            onFocus={onOpen}
            onClick={onOpen}
            onChange={(event) => onChangeQuery(event.target.value.slice(0, 64))}
            onKeyDown={onKeyDown}
          />
          {query !== "" ? (
            <button
              type="button"
              className={styles["clearBtn"]}
              aria-label="Clear search"
              onMouseDown={(event) => event.preventDefault()}
              onClick={onClearQuery}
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
            <SearchShortcut inputId={inputId} onActivate={onOpen} />
          )}
        </label>

        <button
          type="button"
          className={styles["mobileCancel"]}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClose}
        >
          Cancel
        </button>
      </div>
    </>
  );
}
