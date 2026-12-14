"use client";

import type { AdminSnapshot } from "@upb/core/contract/admin";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";
import { bpsToPercentString } from "./rules-form";
import { formatUptime } from "./SystemHealthPanel";

export type PendingConfirm = "pause_orders" | "reset_defaults" | null;

export interface AdminKpis {
  readonly spotActive: number;
  readonly spotTotal: number;
  readonly perpsActive: number;
  readonly perpsTotal: number;
  readonly perpsIds: readonly string[];
  readonly infraConfigured: number;
  readonly infraTotal: number;
}

export interface AdminHeaderProps {
  readonly snapshot: AdminSnapshot;
  readonly kpis: AdminKpis;
  readonly actionBusy: boolean;
  readonly confirming: PendingConfirm;
  readonly statusNotice: { readonly tone: "ok" | "err"; readonly text: string } | null;
  readonly onRequestConfirm: (next: PendingConfirm) => void;
  readonly onConfirmOrdersPause: () => void;
  readonly onConfirmReset: () => void;
  readonly onRefresh: () => void;
  readonly onLock: () => void;
  readonly onDismissNotice: () => void;
}

function formatUsdCap(value: number | null): string {
  return value === null ? "Uncapped" : `$${value.toLocaleString()}`;
}

/**
 * Top Operator Bar, inline confirmation banners for emergency kill-switch and env reset,
 * action status notices, and the 7-card Overview KPI Strip.
 */
export function AdminHeader({
  snapshot,
  kpis,
  actionBusy,
  confirming,
  statusNotice,
  onRequestConfirm,
  onConfirmOrdersPause,
  onConfirmReset,
  onRefresh,
  onLock,
  onDismissNotice,
}: AdminHeaderProps) {
  return (
    <>
      <header className={styles["operatorBar"]}>
        <div className={styles["operatorIdentity"]}>
          <div className={styles["operatorTitleRow"]}>
            <h1>Admin Console</h1>
            <span
              className={cx(
                styles["pill"],
                snapshot.rules.ordersPaused ? styles["pillDown"] : styles["pillUp"],
              )}
            >
              <span className={styles["statusDot"]} aria-hidden="true" />
              {snapshot.rules.ordersPaused ? "Orders Paused" : "Operational"}
            </span>
            <span
              className={cx(
                styles["pill"],
                snapshot.overrides.length > 0 ? styles["pillWarn"] : styles["pillNeutral"],
              )}
            >
              {snapshot.overrides.length}{" "}
              {snapshot.overrides.length === 1 ? "Override" : "Overrides"}
            </span>
          </div>
          <p className={styles["operatorMeta"]}>
            Env: {snapshot.system.nodeEnv} · CoinGecko: {snapshot.system.coingeckoTier} · Uptime:{" "}
            {formatUptime(snapshot.uptimeSec)}
          </p>
        </div>

        <div className={styles["operatorActions"]}>
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => onRequestConfirm("pause_orders")}
            className={cx(
              styles["btn"],
              snapshot.rules.ordersPaused ? styles["btnPositive"] : styles["btnDanger"],
            )}
          >
            {snapshot.rules.ordersPaused ? "Resume All Orders" : "Pause All Orders"}
          </button>
          <button
            type="button"
            disabled={actionBusy || snapshot.overrides.length === 0}
            onClick={() => onRequestConfirm("reset_defaults")}
            className={styles["btn"]}
          >
            Reset to Env Defaults
          </button>
          <button type="button" disabled={actionBusy} onClick={onRefresh} className={styles["btn"]}>
            Refresh
          </button>
          <button type="button" onClick={onLock} className={styles["btn"]}>
            Lock
          </button>
        </div>
      </header>

      {confirming === "pause_orders" ? (
        <div
          className={cx(
            styles["confirmBar"],
            !snapshot.rules.ordersPaused && styles["confirmBarDanger"],
          )}
          role="alertdialog"
          aria-label="Confirm emergency order pause toggle"
        >
          <span>
            {snapshot.rules.ordersPaused
              ? "Resume order creation across all active venues?"
              : "Emergency kill switch: immediately pause all new order builds?"}
          </span>
          <div className={styles["confirmActions"]}>
            <button type="button" className={styles["btn"]} onClick={() => onRequestConfirm(null)}>
              Cancel
            </button>
            <button
              type="button"
              disabled={actionBusy}
              className={cx(
                styles["btn"],
                snapshot.rules.ordersPaused ? styles["btnPositive"] : styles["btnDanger"],
              )}
              onClick={onConfirmOrdersPause}
            >
              {snapshot.rules.ordersPaused ? "Confirm Resume" : "Confirm Pause"}
            </button>
          </div>
        </div>
      ) : null}

      {confirming === "reset_defaults" ? (
        <div
          className={styles["confirmBar"]}
          role="alertdialog"
          aria-label="Confirm reset defaults"
        >
          <span>
            Clear all {snapshot.overrides.length} runtime overrides and restore server{" "}
            <code>.env</code> defaults?
          </span>
          <div className={styles["confirmActions"]}>
            <button type="button" className={styles["btn"]} onClick={() => onRequestConfirm(null)}>
              Cancel
            </button>
            <button
              type="button"
              disabled={actionBusy}
              className={cx(styles["btn"], styles["btnPrimarySm"])}
              onClick={onConfirmReset}
            >
              Confirm Reset
            </button>
          </div>
        </div>
      ) : null}

      {statusNotice !== null ? (
        <div
          className={cx(
            styles["alert"],
            statusNotice.tone === "ok" ? styles["alertSuccess"] : styles["alertError"],
          )}
          role={statusNotice.tone === "err" ? "alert" : "status"}
        >
          <div className={styles["bannerRow"]}>
            <span>{statusNotice.text}</span>
            <button
              type="button"
              className={cx(styles["btn"], styles["btnGhost"])}
              onClick={onDismissNotice}
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <dl className={styles["kpiGrid"]} aria-label="Overview metrics">
        <div className={styles["kpiCard"]}>
          <dt>Active Spot Venues</dt>
          <dd className={styles["kpiVal"]}>
            {kpis.spotActive} / {kpis.spotTotal}
          </dd>
          <dd className={styles["kpiNote"]}>{snapshot.rules.pausedSources.length} paused</dd>
        </div>
        <div className={styles["kpiCard"]}>
          <dt>Active Perps Venues</dt>
          <dd className={styles["kpiVal"]}>
            {kpis.perpsActive} / {kpis.perpsTotal}
          </dd>
          <dd className={styles["kpiNote"]}>
            {snapshot.rules.perpsEnabled ? "Perps enabled" : "Perps disabled"}
          </dd>
        </div>
        <div className={styles["kpiCard"]}>
          <dt>Configured Infra</dt>
          <dd className={styles["kpiVal"]}>
            {kpis.infraConfigured} / {kpis.infraTotal}
          </dd>
          <dd className={styles["kpiNote"]}>{snapshot.system.rpcEndpointCount} RPC endpoints</dd>
        </div>
        <div className={styles["kpiCard"]}>
          <dt>Max Protocol Fee Cap</dt>
          <dd className={styles["kpiVal"]}>
            {bpsToPercentString(snapshot.rules.maxProtocolFeeBps)}%
          </dd>
          <dd className={styles["kpiNote"]}>Hard ceiling 1.00% (100 bps)</dd>
        </div>
        <div className={styles["kpiCard"]}>
          <dt>Max Order USD Cap</dt>
          <dd className={styles["kpiVal"]}>{formatUsdCap(snapshot.rules.maxOrderUsd)}</dd>
          <dd className={styles["kpiNote"]}>Single order limit</dd>
        </div>
        <div className={styles["kpiCard"]}>
          <dt>Daily Wallet Cap</dt>
          <dd className={styles["kpiVal"]}>{formatUsdCap(snapshot.rules.walletDailyUsd)}</dd>
          <dd className={styles["kpiNote"]}>24h rolling per wallet</dd>
        </div>
        <div className={styles["kpiCard"]}>
          <dt>Uptime &amp; Orders</dt>
          <dd className={styles["kpiVal"]}>{formatUptime(snapshot.uptimeSec)}</dd>
          <dd className={styles["kpiNote"]}>
            {snapshot.system.activeOrders} active / {snapshot.system.totalOrders} total
          </dd>
        </div>
      </dl>
    </>
  );
}
