"use client";

import { useState } from "react";
import { useResource } from "../../lib/api/useResource";
import styles from "./Announcement.module.css";

/**
 * Live operations banner driven by `/admin/rules` (`GET /api/v1/meta -> ops.maintenanceBanner`
 * and `ops.ordersPaused`), keeping the public web app synced with Admin Console announcements.
 */
export function OpsBanner() {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const [dismissedText, setDismissedText] = useState<string | null>(null);

  const ops = meta.data?.ops;
  if (ops === undefined) return null;

  const message =
    ops.maintenanceBanner ??
    (ops.ordersPaused ? "New trade execution is temporarily paused by operations." : null);
  if (message === null || message.trim().length === 0) return null;
  if (!ops.ordersPaused && dismissedText === message) return null;

  return (
    <aside className={styles["bar"]} role="status" aria-label="Operations notice">
      <p className={styles["text"]}>{message}</p>
      {!ops.ordersPaused ? (
        <button
          type="button"
          className={styles["close"]}
          aria-label="Dismiss operations notice"
          onClick={() => setDismissedText(message)}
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
      ) : null}
    </aside>
  );
}
