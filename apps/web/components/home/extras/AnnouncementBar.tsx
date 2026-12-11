"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PROVIDER_PROFILES } from "../../../lib/providers/catalog";
import styles from "./Extras.module.css";

export const ANNOUNCE_STORAGE_KEY = "pennysia.announce.dismissed";
export const ANNOUNCE_VERSION = "2026-12-sources-15";

export interface AnnouncementBarProps {
  readonly sourceCount?: number;
  readonly href?: string;
}

/**
 * Quiet dismissible top announcement strip highlighting Pennysia's live Solana liquidity sources
 * and instant fill-quality audit, persisted for the current browser session in sessionStorage.
 */
export function AnnouncementBar({
  sourceCount = PROVIDER_PROFILES.length,
  href = "/report",
}: AnnouncementBarProps) {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(ANNOUNCE_STORAGE_KEY) === ANNOUNCE_VERSION) {
        setDismissed(true);
      }
    } catch {
      // Storage unavailable (private mode or sandboxed frame); leave strip visible.
    }
  }, []);

  if (dismissed) return null;

  const dismiss = () => {
    try {
      window.sessionStorage.setItem(ANNOUNCE_STORAGE_KEY, ANNOUNCE_VERSION);
    } catch {
      // Best-effort session persistence.
    }
    setDismissed(true);
  };

  return (
    <aside className={styles["announceBar"]} aria-label="Announcement">
      <p className={styles["announceCopy"]}>
        <span>
          Pennysia quotes {sourceCount} live Solana liquidity sources with zero platform fee and an
          instant fill-quality audit.
        </span>
        <Link href={href} className={styles["announceLink"]} prefetch={false}>
          Run fill audit →
        </Link>
      </p>
      <button
        type="button"
        className={styles["announceClose"]}
        aria-label="Dismiss announcement"
        onClick={dismiss}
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
