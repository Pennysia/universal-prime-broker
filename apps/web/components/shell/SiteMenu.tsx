"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { resolveTheme, THEME_COOKIE, THEME_MAX_AGE, type Theme } from "../../lib/ui/theme";
import { CompassIcon, OPEN_INTRO_EVENT } from "./IntroButton";
import styles from "./Menu.module.css";

function activeTheme(): Theme {
  const prefersDark =
    typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
  return resolveTheme(document.documentElement.dataset["theme"], prefersDark);
}

function setTheme(next: Theme) {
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

/** Two-column site menu (☰): personal navigation plus Intro (mobile), Dark mode, and language. */
export function SiteMenu({ initialOpen = false }: { initialOpen?: boolean } = {}) {
  const [dark, setDark] = useState(false);
  const { open, setOpen, toggle, ref, hoverProps } = usePopover({
    hover: true,
    onOpen: () => setDark(activeTheme() === "dark"),
  });
  const shown = open || initialOpen;
  const presence = usePresence(shown);

  const toggleDark = () => {
    const next: Theme = dark ? "light" : "dark";
    setTheme(next);
    setDark(next === "dark");
  };

  const close = () => setOpen(false);

  return (
    <div className={styles["anchor"]} ref={ref} {...hoverProps}>
      <button
        type="button"
        className={styles["menuBtn"]}
        aria-label="Menu"
        aria-haspopup="menu"
        aria-expanded={shown}
        onClick={toggle}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 9h14M5 15h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {presence.mounted ? (
        <div
          className={cx(styles["menu"], styles["menuRight"])}
          role="menu"
          aria-label="Menu"
          data-dropdown="down"
          data-state={presence.state}
        >
          <div className={cx(styles["cols"], styles["cols2"])}>
            <div className={styles["col"]}>
              <fieldset className={styles["group"]}>
                <legend className={styles["groupLabel"]}>You</legend>
                <button
                  type="button"
                  role="menuitem"
                  className={cx(styles["item"], styles["mobileOnly"])}
                  onClick={() => {
                    close();
                    window.dispatchEvent(new Event(OPEN_INTRO_EVENT));
                  }}
                >
                  <CompassIcon className={styles["menuIcon"]} />
                  Intro
                </button>
                <Link role="menuitem" href="/portfolio" className={styles["item"]} onClick={close}>
                  <MenuIcon>
                    <rect x="3" y="7" width="18" height="13" rx="2.5" />
                    <path d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4h5A1.5 1.5 0 0 1 16 5.5V7M3 12.5h18" />
                  </MenuIcon>
                  Portfolio
                </Link>
                <Link role="menuitem" href="/report" className={styles["item"]} onClick={close}>
                  <MenuIcon>
                    <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
                    <path d="M9 8h6M9 12h6" />
                  </MenuIcon>
                  Fill Report
                </Link>
                <Link role="menuitem" href="/bookmarks" className={styles["item"]} onClick={close}>
                  <MenuIcon>
                    <path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.2-6.5 4.2v-16a1 1 0 0 1 1-1z" />
                  </MenuIcon>
                  Watchlist
                </Link>
                <Link role="menuitem" href="/swap" className={styles["item"]} onClick={close}>
                  <MenuIcon>
                    <path d="M7 7h11l-3-3M17 17H6l3 3" />
                  </MenuIcon>
                  Swap
                </Link>
              </fieldset>
            </div>
            <div className={styles["col"]}>
              <fieldset className={styles["group"]}>
                <legend className={styles["groupLabel"]}>Settings</legend>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={dark}
                  className={styles["item"]}
                  onClick={toggleDark}
                >
                  <MenuIcon>
                    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
                  </MenuIcon>
                  Dark mode
                  <span className={styles["switch"]} aria-hidden="true">
                    <span className={styles["switchKnob"]} />
                  </span>
                </button>
                <p className={styles["rowStatic"]}>
                  <MenuIcon>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
                  </MenuIcon>
                  Language
                  <span className={styles["rowValue"]}>English</span>
                </p>
                <Link
                  role="menuitem"
                  href="/providers#status"
                  className={styles["item"]}
                  onClick={close}
                >
                  <MenuIcon>
                    <path d="M3 12h4l3-7 4 14 3-7h4" />
                  </MenuIcon>
                  Providers &amp; status
                </Link>
              </fieldset>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
