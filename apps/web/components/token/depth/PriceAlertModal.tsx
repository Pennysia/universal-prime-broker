"use client";

/**
 * Native `<dialog>` modal for Web Push price alerts: checks `GET /api/v1/alerts/vapid`,
 * lets the user choose above/below and a positive decimal USD target (validated with
 * `@upb/core/decimal`), and registers the alert via `POST /api/v1/alerts`. Fails closed
 * cleanly when server alerts or browser Push notifications are unavailable.
 */

import { priceE18FromDecimal } from "@upb/core/decimal";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import styles from "./Depth.module.css";
import {
  type AlertDirection,
  type AlertView,
  base64UrlToUint8Array,
  type VapidStatusResponse,
} from "./types";

export interface PriceAlertModalProps {
  readonly open: boolean;
  readonly mint: string;
  readonly symbol: string;
  readonly currentPriceUsd?: number | null | undefined;
  readonly initialVapid?: VapidStatusResponse | null | undefined;
  readonly onClose: () => void;
  readonly onCreated?: ((alert: AlertView) => void) | undefined;
}

type SubmitState =
  | { readonly kind: "idle" }
  | { readonly kind: "submitting" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "success"; readonly message: string };

async function obtainPushSubscription(publicKey: string): Promise<PushSubscription> {
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  ) {
    throw new Error("This browser does not support Web Push notifications.");
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was not granted.");
  }
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  if (existing !== null) return existing;
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToUint8Array(publicKey),
  });
}

export function PriceAlertModal({
  open,
  mint,
  symbol,
  currentPriceUsd = null,
  initialVapid = null,
  onClose,
  onCreated,
}: PriceAlertModalProps) {
  const titleId = useId();
  const inputId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [vapid, setVapid] = useState<VapidStatusResponse | null>(initialVapid);
  const [vapidLoading, setVapidLoading] = useState<boolean>(open && initialVapid === null);
  const [vapidError, setVapidError] = useState<string | null>(null);
  const [direction, setDirection] = useState<AlertDirection>("above");
  const [priceText, setPriceText] = useState<string>("");
  const [submit, setSubmit] = useState<SubmitState>({ kind: "idle" });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  useEffect(() => {
    if (!open || vapid !== null) return;
    const controller = new AbortController();
    setVapidLoading(true);
    setVapidError(null);
    fetch("/api/v1/alerts/vapid", {
      signal: controller.signal,
      headers: { accept: "application/json" },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as VapidStatusResponse;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setVapid(payload);
        setVapidLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setVapidError(err instanceof Error ? err.message : "Could not check alert availability");
        setVapidLoading(false);
      });
    return () => controller.abort();
  }, [open, vapid]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!vapid?.enabled) return;

    const trimmed = priceText.trim();
    const parsed = priceE18FromDecimal(trimmed);
    if (!parsed.ok) {
      setSubmit({
        kind: "error",
        message: "Enter a positive decimal USD price (for example 150.25).",
      });
      return;
    }

    setSubmit({ kind: "submitting" });
    try {
      const subscription = await obtainPushSubscription(vapid.publicKey);
      const res = await fetch("/api/v1/alerts", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          mint,
          symbol,
          direction,
          targetPriceUsd: trimmed,
          subscription: subscription.toJSON(),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `Alert creation failed (HTTP ${res.status})`);
      }
      const body = (await res.json()) as { alert: AlertView };
      setSubmit({
        kind: "success",
        message: `Alert set for ${symbol} ${direction} $${body.alert.targetPriceUsd}.`,
      });
      setPriceText("");
      onCreated?.(body.alert);
    } catch (err: unknown) {
      setSubmit({
        kind: "error",
        message: err instanceof Error ? err.message : "Unable to create alert.",
      });
    }
  };

  if (!open) return null;

  const alertsEnabled = vapid?.enabled === true;

  return (
    <dialog
      ref={dialogRef}
      className={styles["dialog"]}
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className={styles["dialogInner"]}>
        <div className={styles["dialogHead"]}>
          <div>
            <h2 id={titleId} className={styles["dialogTitle"]}>
              {symbol} price alert
            </h2>
            <p className={styles["dialogSub"]}>
              {currentPriceUsd !== null
                ? `Current spot: ${formatUsd(currentPriceUsd)}`
                : "Receive a browser notification when your target is reached."}
            </p>
          </div>
          <button
            type="button"
            className={styles["closeBtn"]}
            aria-label="Close price alert dialog"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        {vapidLoading ? (
          <div className={styles["notice"]} role="status">
            Checking alert availability…
          </div>
        ) : vapidError !== null ? (
          <div className={cx(styles["notice"], styles["noticeError"])} role="status">
            Price alerts are unavailable ({vapidError}).
          </div>
        ) : !alertsEnabled ? (
          <div className={styles["notice"]} role="status">
            Price alerts are currently disabled on this server.
          </div>
        ) : (
          <form className={styles["alertForm"]} onSubmit={handleSubmit}>
            <fieldset className={styles["dirFieldset"]}>
              <legend className={styles["fieldLabel"]}>Trigger when price moves</legend>
              <div
                className={cx(
                  styles["dirToggle"],
                  direction === "below" && styles["dirToggleBelow"],
                )}
                data-active={direction}
              >
                {(["above", "below"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={direction === option}
                    className={cx(styles["dirBtn"], direction === option && styles["dirBtnActive"])}
                    onClick={() => setDirection(option)}
                  >
                    {option === "above" ? "Above" : "Below"}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className={styles["field"]}>
              <label htmlFor={inputId} className={styles["fieldLabel"]}>
                Target price (USD)
              </label>
              <div className={styles["priceInputWrap"]}>
                <span className={styles["currencyPrefix"]} aria-hidden="true">
                  $
                </span>
                <input
                  id={inputId}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={currentPriceUsd !== null ? String(currentPriceUsd) : "0.00"}
                  className={styles["priceInput"]}
                  value={priceText}
                  onChange={(e) => {
                    setPriceText(e.target.value);
                    if (submit.kind !== "idle") setSubmit({ kind: "idle" });
                  }}
                />
              </div>
            </div>

            {submit.kind === "error" ? (
              <div className={cx(styles["notice"], styles["noticeError"])} role="alert">
                {submit.message}
              </div>
            ) : submit.kind === "success" ? (
              <div className={cx(styles["notice"], styles["noticeSuccess"])} role="status">
                {submit.message}
              </div>
            ) : null}

            <div className={styles["dialogActions"]}>
              <button type="button" className={styles["secondaryBtn"]} onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className={styles["primaryBtn"]}
                disabled={submit.kind === "submitting" || priceText.trim().length === 0}
              >
                {submit.kind === "submitting" ? "Creating…" : "Create alert"}
              </button>
            </div>
          </form>
        )}

        {!alertsEnabled && !vapidLoading ? (
          <div className={styles["dialogActions"]}>
            <button type="button" className={styles["secondaryBtn"]} onClick={onClose}>
              Close
            </button>
          </div>
        ) : null}
      </div>
    </dialog>
  );
}
