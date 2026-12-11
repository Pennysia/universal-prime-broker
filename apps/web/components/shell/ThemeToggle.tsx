"use client";

import { oppositeTheme, resolveTheme, THEME_COOKIE, THEME_MAX_AGE } from "../../lib/ui/theme";
import styles from "./ThemeToggle.module.css";

function writeThemeCookie(next: "light" | "dark"): void {
  document.documentElement.dataset["theme"] = next;
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  // biome-ignore lint/suspicious/noDocumentCookie: first-party light/dark display preference.
  document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=${THEME_MAX_AGE}; samesite=lax${secure}`;
}

/** Switches light and dark themes with zero hydration flash (icon visibility is CSS-driven). */
export function ThemeToggle() {
  const onToggle = () => {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const current = resolveTheme(document.documentElement.dataset["theme"], prefersDark);
    writeThemeCookie(oppositeTheme(current));
  };

  return (
    <button
      type="button"
      className={styles["button"]}
      aria-label="Toggle color theme"
      title="Switch light / dark theme"
      onClick={onToggle}
    >
      <svg
        className={styles["sun"]}
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
      <svg
        className={styles["moon"]}
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
      </svg>
    </button>
  );
}
