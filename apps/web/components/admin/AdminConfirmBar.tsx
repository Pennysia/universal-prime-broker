"use client";

import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";
import { useAdmin } from "./AdminContext";

/** Inline confirmation banners for emergency kill-switch / env reset and status toast. */
export function AdminConfirmBar() {
  const admin = useAdmin();
  if (admin.snapshot === null) return null;
  const paused = admin.snapshot.rules.ordersPaused;

  return (
    <>
      {admin.confirming === "pause_orders" ? (
        <div
          className={cx(styles["confirmBar"], !paused && styles["confirmBarDanger"])}
          role="alert"
        >
          <p className={styles["confirmText"]}>
            {paused
              ? "Resume spot order execution for all non-paused venues?"
              : "Emergency kill switch: immediately block all new spot order builds and submits?"}
          </p>
          <div className={styles["confirmActions"]}>
            <button
              type="button"
              disabled={admin.actionBusy}
              onClick={admin.confirmOrdersPause}
              className={cx(styles["btn"], paused ? styles["btnPositive"] : styles["btnDanger"])}
            >
              {paused ? "Confirm Resume" : "Confirm Pause"}
            </button>
            <button
              type="button"
              disabled={admin.actionBusy}
              onClick={() => admin.setConfirming(null)}
              className={styles["btn"]}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {admin.confirming === "reset_defaults" ? (
        <div className={styles["confirmBar"]} role="alert">
          <p className={styles["confirmText"]}>
            Reset all {admin.snapshot.overrides.length} runtime override(s) back to .env defaults?
          </p>
          <div className={styles["confirmActions"]}>
            <button
              type="button"
              disabled={admin.actionBusy}
              onClick={admin.confirmReset}
              className={cx(styles["btn"], styles["btnPrimary"])}
            >
              Confirm Reset
            </button>
            <button
              type="button"
              disabled={admin.actionBusy}
              onClick={() => admin.setConfirming(null)}
              className={styles["btn"]}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {admin.statusNotice !== null ? (
        <div
          className={cx(
            styles["alert"],
            admin.statusNotice.tone === "ok" ? styles["alertOk"] : styles["alertErr"],
          )}
          role="status"
        >
          <div className={styles["noticeRow"]}>
            <span>{admin.statusNotice.text}</span>
            <button type="button" onClick={admin.dismissNotice} className={styles["noticeDismiss"]}>
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
