"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Account.module.css";
import { QrSvg } from "./QrSvg";

export interface DepositModalProps {
  readonly open: boolean;
  readonly address: string;
  readonly onClose: () => void;
}

/** Accessible `<dialog>` modal showing a pure-SVG QR code and monospace Solana receive address. */
export function DepositModal({ open, address, onClose }: DepositModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const timerRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);
  const titleId = useId();

  useEffect(() => {
    const el = dialogRef.current;
    if (!open || el === null) return;
    if (typeof el.showModal === "function") {
      try {
        if (!el.matches(":modal")) {
          if (el.open) el.close();
          el.showModal();
        }
      } catch {
        if (!el.open) el.showModal();
      }
    }
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (el.open && typeof el.close === "function") el.close();
    };
  }, [open]);

  useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);

  if (!open) return null;

  const onCopy = () => {
    void navigator.clipboard?.writeText(address).then(
      () => {
        setCopied(true);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
          setCopied(false);
          timerRef.current = null;
        }, 1800);
      },
      () => undefined,
    );
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: native <dialog> handles Escape via onCancel; click dismisses on backdrop.
    <dialog
      ref={dialogRef}
      open
      aria-modal="true"
      aria-labelledby={titleId}
      className={styles["dialog"]}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles["panel"]}>
        <button type="button" className={styles["close"]} aria-label="Close" onClick={onClose}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>

        <div>
          <h2 id={titleId} className={styles["title"]}>
            Deposit to wallet
          </h2>
          <p className={styles["subtitle"]}>
            Scan the QR code or copy your address to receive funds directly on-chain.
          </p>
        </div>

        <div className={styles["qrCard"]}>
          <div className={styles["qrPlate"]}>
            <QrSvg value={address} label={`Solana deposit QR code for ${address}`} />
          </div>
        </div>

        <div className={styles["addressBox"]}>
          <span className={styles["addressLabel"]}>Wallet address</span>
          <code className={styles["monoAddress"]}>{address}</code>
          <button
            type="button"
            className={cx(styles["primaryBtn"], styles["fullWidth"])}
            onClick={onCopy}
          >
            {copied ? "Address copied" : "Copy address"}
          </button>
        </div>

        <div className={styles["callout"]} role="note">
          <span className={styles["calloutTitle"]}>Solana mainnet (SOL &amp; SPL tokens only)</span>
          <p className={styles["calloutBody"]}>
            Send only SOL or SPL tokens on Solana mainnet to this address. Assets sent from other
            networks cannot be recovered.
          </p>
        </div>
      </div>
    </dialog>
  );
}
