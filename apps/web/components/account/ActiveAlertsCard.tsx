"use client";

import { useCallback, useEffect, useState } from "react";
import styles from "./PrimeFinancingCard.module.css";

interface AlertItemWire {
  readonly id: string;
  readonly symbol: string;
  readonly direction: "above" | "below";
  readonly targetPriceUsd: string;
}

export interface ActiveAlertsCardProps {
  readonly fetchFn?: typeof fetch;
}

/** Shows armed Web Push price & pre-liquidation alerts for this browser with 1-click delete. */
export function ActiveAlertsCard({ fetchFn = fetch }: ActiveAlertsCardProps) {
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<readonly AlertItemWire[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    async (ep: string, signal?: AbortSignal) => {
      try {
        const res = await fetchFn(`/api/v1/alerts?endpoint=${encodeURIComponent(ep)}`, {
          headers: { accept: "application/json" },
          ...(signal !== undefined ? { signal } : {}),
        });
        if (!res.ok) return;
        const body = (await res.json()) as { alerts?: readonly AlertItemWire[] };
        if (!signal?.aborted && Array.isArray(body.alerts)) setAlerts(body.alerts);
      } catch {
        // Silently stay hidden if unavailable.
      }
    },
    [fetchFn],
  );

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    const ctrl = new AbortController();
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.pushManager?.getSubscription() ?? null)
      .then((sub) => {
        if (ctrl.signal.aborted || !sub?.endpoint) return;
        setEndpoint(sub.endpoint);
        return load(sub.endpoint, ctrl.signal);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [load]);

  if (endpoint === null || alerts.length === 0) return null;

  const remove = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetchFn(
        `/api/v1/alerts/${encodeURIComponent(id)}?endpoint=${encodeURIComponent(endpoint)}`,
        { method: "DELETE" },
      );
      if (res.ok) setAlerts((prev) => prev.filter((a) => a.id !== id));
    } catch {
      // Network error; keep current alert visible so user can retry.
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className={styles["card"]} aria-label="Active price and liquidation alerts">
      <div className={styles["head"]}>
        <h2 className={styles["title"]}>Active alerts</h2>
        <span className={styles["source"]}>{alerts.length} armed</span>
      </div>
      <ul className={styles["list"]}>
        {alerts.map((a) => (
          <li key={a.id} className={styles["row"]}>
            <div className={styles["left"]}>
              <span className={styles["sym"]}>
                {a.symbol} {a.direction === "above" ? "≥" : "≤"} ${a.targetPriceUsd}
              </span>
              <span className={styles["meta"]}>Web Push notification</span>
            </div>
            <button
              type="button"
              className={styles["source"]}
              disabled={busyId === a.id}
              onClick={() => void remove(a.id)}
            >
              {busyId === a.id ? "…" : "Remove"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
