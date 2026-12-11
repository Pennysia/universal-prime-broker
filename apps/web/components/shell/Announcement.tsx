"use client";

import { useState } from "react";
import styles from "./Announcement.module.css";

export const ANNOUNCE_COOKIE = "upb_announce";
export const ANNOUNCE_ID = "2026-12-beta";
const ANNOUNCE_MAX_AGE = 60 * 60 * 24 * 30;

/** Closable Pennysia navy announcement strip above the sticky navbar. */
export function Announcement() {
  const [open, setOpen] = useState(true);
  if (!open) return null;

  const close = () => {
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    // biome-ignore lint/suspicious/noDocumentCookie: first-party UI dismissal preference cookie.
    document.cookie = `${ANNOUNCE_COOKIE}=${ANNOUNCE_ID}; path=/; max-age=${ANNOUNCE_MAX_AGE}; samesite=lax${secure}`;
    setOpen(false);
  };

  return (
    <aside className={styles["bar"]} aria-label="Announcement">
      <p className={styles["text"]}>
        Pennysia Universal Prime Broker — zero platform fee, up to 11 Solana providers, on-chain
        minimum guard.
      </p>
      <button
        type="button"
        className={styles["close"]}
        aria-label="Close announcement"
        onClick={close}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M6 6l12 12M18 6L6 18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </aside>
  );
}
