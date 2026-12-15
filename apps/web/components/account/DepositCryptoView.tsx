"use client";

import type { ReactNode } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./DepositModal.module.css";
import { DepositIcon, TokenBadgeStack } from "./DepositViews";
import { QrSvg } from "./QrSvg";

export function DepositCryptoView({
  address,
  copied,
  onCopy,
}: {
  readonly address: string;
  readonly copied: boolean;
  readonly onCopy: () => void;
}): ReactNode {
  return (
    <>
      <p className={styles["cryptoLead"]}>
        <TokenBadgeStack />
        <span>
          <strong>SOL and every Solana token</strong> arrive here, usually within seconds.
        </span>
      </p>

      <div className={styles["qrCard"]}>
        <div className={styles["qrPlate"]}>
          <QrSvg value={address} label={`Solana deposit QR code for ${address}`} />
        </div>
      </div>

      <div className={styles["addressWrap"]}>
        <span className={styles["addressLabel"]}>Your Solana address</span>
        <button
          type="button"
          className={styles["addressBtn"]}
          onClick={onCopy}
          aria-label={copied ? "Address copied" : `Copy address ${address}`}
        >
          <code className={styles["monoAddress"]}>
            <span className={styles["addressEdge"]}>{address.slice(0, 4)}</span>
            {address.slice(4, -4)}
            <span className={styles["addressEdge"]}>{address.slice(-4)}</span>
          </code>
          <span className={cx(styles["copyIcon"], copied && styles["copyIconDone"])}>
            <DepositIcon size={16}>
              {copied ? (
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              ) : (
                <>
                  <rect x="9" y="9" width="11" height="11" rx="2.5" />
                  <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
                </>
              )}
            </DepositIcon>
          </span>
        </button>
      </div>

      <button type="button" className={styles["primaryBtn"]} onClick={onCopy}>
        {copied ? "Address copied" : "Copy address"}
      </button>

      <div className={styles["warnCallout"]} role="note">
        <DepositIcon size={16}>
          <path d="M12 4l9 16H3z" />
          <path d="M12 10v4M12 17h.01" />
        </DepositIcon>
        <p className={styles["warnBody"]}>
          <strong>Solana mainnet only (SOL &amp; SPL tokens).</strong> Tokens sent on Ethereum,
          Base, Tron, or any other network cannot arrive here and may be lost.
        </p>
      </div>
    </>
  );
}
