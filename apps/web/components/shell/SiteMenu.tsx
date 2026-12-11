"use client";

import Link from "next/link";
import { useState } from "react";
import { usePopover } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { resolveTheme, THEME_COOKIE, THEME_MAX_AGE, type Theme } from "../../lib/ui/theme";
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

/** Two-column site menu (☰): quick navigation plus Dark mode switch and language. */
export function SiteMenu() {
  const { open, setOpen, toggle, ref } = usePopover();
  const [dark, setDark] = useState(false);

  const onToggleMenu = () => {
    if (!open) setDark(activeTheme() === "dark");
    toggle();
  };

  const toggleDark = () => {
    const next: Theme = dark ? "light" : "dark";
    setTheme(next);
    setDark(next === "dark");
  };

  const close = () => setOpen(false);

  return (
    <div className={styles["anchor"]} ref={ref}>
      <button
        type="button"
        className={styles["menuBtn"]}
        aria-label="Menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggleMenu}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 9h14M5 15h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {open ? (
        <div className={cx(styles["menu"], styles["menuRight"])} role="menu" aria-label="Menu">
          <div className={cx(styles["cols"], styles["cols2"])}>
            <div className={styles["col"]}>
              <fieldset className={styles["group"]}>
                <legend className={styles["groupLabel"]}>You</legend>
                <Link role="menuitem" href="/portfolio" className={styles["item"]} onClick={close}>
                  Portfolio
                </Link>
                <Link role="menuitem" href="/report" className={styles["item"]} onClick={close}>
                  Fill Report
                </Link>
                <Link role="menuitem" href="/bookmarks" className={styles["item"]} onClick={close}>
                  Watchlist
                </Link>
                <Link role="menuitem" href="/swap" className={styles["item"]} onClick={close}>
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
                  Dark mode
                  <span className={styles["switch"]} aria-hidden="true">
                    <span className={styles["switchKnob"]} />
                  </span>
                </button>
                <p className={styles["rowStatic"]}>
                  Language
                  <span className={styles["rowValue"]}>English</span>
                </p>
                <Link role="menuitem" href="/status" className={styles["item"]} onClick={close}>
                  Data status
                </Link>
              </fieldset>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
