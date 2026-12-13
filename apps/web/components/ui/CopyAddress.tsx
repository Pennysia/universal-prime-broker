"use client";

import { useState } from "react";
import { shortAddress } from "../../lib/ui/links";
import styles from "./CopyAddress.module.css";

/** Compact pill button that copies a Solana mint or address to the clipboard. */
export function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);

  const onCopy = () => {
    void navigator.clipboard?.writeText(address).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      },
      () => undefined,
    );
  };

  return (
    <button
      type="button"
      className={styles["btn"]}
      title={address}
      aria-label={`Copy address ${address}`}
      onClick={onCopy}
    >
      <span className={styles["mono"]}>{copied ? "Copied" : shortAddress(address, 6)}</span>
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {copied ? (
          <path d="M5 13l4 4L19 7" />
        ) : (
          <>
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </>
        )}
      </svg>
    </button>
  );
}
