"use client";

import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { oppositeTheme, resolveTheme, THEME_COOKIE, THEME_MAX_AGE } from "../../lib/ui/theme";
import { useSheetDrag } from "../wallet/use-sheet-drag";
import { CompassIcon, OPEN_INTRO_EVENT } from "./IntroButton";
import styles from "./Menu.module.css";
import themeStyles from "./ThemeToggle.module.css";

function toggleDocumentTheme(): void {
  const prefersDark =
    typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const current = resolveTheme(document.documentElement.dataset["theme"], prefersDark);
  const next = oppositeTheme(current);
  document.documentElement.dataset["theme"] = next;
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  // biome-ignore lint/suspicious/noDocumentCookie: first-party theme preference cookie.
  document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=${THEME_MAX_AGE}; samesite=lax${secure}`;
}

function MenuIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      className={styles["menuIcon"]}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/**
 * Mobile & tablet hamburger menu (☰) opening as a single-column portaled modal / draggable bottom
 * sheet matching the footer More menu, Sign-in, Deposit, and Intro modals.
 */
export function SiteMenu({ initialOpen = false }: { initialOpen?: boolean } = {}) {
  const [open, setOpen] = useState(initialOpen);
  const presence = usePresence(open, 240);
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useCallback(() => setOpen(false), []);

  useSheetDrag(sheetRef, presence.mounted && presence.state === "open", close);

  useEffect(() => {
    if (!presence.mounted || presence.state !== "open") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presence.mounted, presence.state]);

  const sheet = presence.mounted ? (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape listener and Close button handle keyboard dismissal.
    // biome-ignore lint/a11y/noStaticElementInteractions: Backdrop click dismisses modal when clicking outside the sheet.
    <div
      className={styles["sheetBackdrop"]}
      data-state={presence.state}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={sheetRef}
        className={styles["sheetCard"]}
        data-state={presence.state}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <span className={styles["sheetHandle"]} aria-hidden="true" />
        <div className={styles["sheetHead"]}>
          <h2 id={titleId} className={styles["sheetTitle"]}>
            Menu
          </h2>
          <button type="button" className={styles["sheetClose"]} aria-label="Close" onClick={close}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className={styles["sheetBody"]}>
          <div className={cx(styles["cols"], styles["cols1"])}>
            <div className={styles["col"]}>
              <fieldset className={styles["group"]}>
                <legend className={styles["groupLabel"]}>You</legend>
                <button
                  type="button"
                  role="menuitem"
                  className={styles["item"]}
                  onClick={() => {
                    close();
                    window.dispatchEvent(new Event(OPEN_INTRO_EVENT));
                  }}
                >
                  <CompassIcon className={styles["menuIcon"]} />
                  Intro
                </button>
                <Link role="menuitem" href="/bookmarks" className={styles["item"]} onClick={close}>
                  <MenuIcon>
                    <path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.2-6.5 4.2v-16a1 1 0 0 1 1-1z" />
                  </MenuIcon>
                  Watchlist
                </Link>
              </fieldset>
            </div>
            <div className={styles["col"]}>
              <fieldset className={styles["group"]}>
                <legend className={styles["groupLabel"]}>Settings</legend>
                <button
                  type="button"
                  role="menuitem"
                  className={styles["item"]}
                  aria-label="Toggle color theme"
                  onClick={toggleDocumentTheme}
                >
                  <svg
                    className={cx(styles["menuIcon"], themeStyles["sun"])}
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                  </svg>
                  <svg
                    className={cx(styles["menuIcon"], themeStyles["moon"])}
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
                  </svg>
                  Theme
                </button>
                <p className={styles["rowStatic"]}>
                  <MenuIcon>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
                  </MenuIcon>
                  Language
                  <span className={styles["rowValue"]}>English</span>
                </p>
              </fieldset>
            </div>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className={styles["anchor"]}>
      <button
        type="button"
        className={styles["menuBtn"]}
        aria-label="Menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 9h14M5 15h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {sheet !== null
        ? typeof document !== "undefined"
          ? createPortal(sheet, document.body)
          : sheet
        : null}
    </div>
  );
}
