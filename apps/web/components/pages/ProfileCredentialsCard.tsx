"use client";

import { useState } from "react";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import type { WalletAuth } from "../../lib/wallet/WalletProvider";
import { Avatar } from "../wallet/Avatar";
import styles from "./ProfileCredentialsCard.module.css";

export interface ProfileCredentialsCardProps {
  readonly connectedAddress: string | null;
  readonly walletName: string | null;
  readonly auth: WalletAuth | null;
  readonly copied?: boolean;
  readonly onCopy?: () => void;
  readonly onDeposit: () => void;
  readonly onWithdraw: () => void;
  readonly onExportKey: () => void;
  readonly onSignOut: () => void;
  readonly onSignIn: () => void;
}

/**
 * Profile credentials and account action bar housing every control previously inside the
 * header account dropdown: identity/email, wallet address copy, Deposit, Withdraw, Explorer,
 * Export private key (embedded wallets), and Sign out.
 */
export function ProfileCredentialsCard({
  connectedAddress,
  walletName,
  auth,
  copied: copiedProp,
  onCopy,
  onDeposit,
  onWithdraw,
  onExportKey,
  onSignOut,
  onSignIn,
}: ProfileCredentialsCardProps) {
  const [localCopied, setLocalCopied] = useState(false);
  const copied = copiedProp ?? localCopied;
  const handleCopy = () => {
    if (onCopy !== undefined) return onCopy();
    if (connectedAddress === null || typeof navigator === "undefined") return;
    void navigator.clipboard?.writeText(connectedAddress).then(
      () => setLocalCopied(true),
      () => undefined,
    );
  };
  if (connectedAddress === null) {
    return (
      <section className={styles["card"]} aria-label="Account credentials">
        <div className={styles["signedOut"]}>
          <div className={styles["signedOutCopy"]}>
            <p className={styles["primaryLabel"]}>Not signed in</p>
            <p className={styles["signedOutDesc"]}>
              Sign in to view your Solana wallet credentials, holdings, perpetual positions, and
              account controls.
            </p>
          </div>
          {auth?.openSignIn ? (
            <button
              type="button"
              className={cx(styles["actionBtn"], styles["actionPrimary"])}
              onClick={onSignIn}
            >
              Sign in
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  const label = auth?.email ?? walletName ?? (auth?.embedded ? "Pennysia wallet" : "Solana wallet");
  const walletLabel = walletName ?? (auth?.embedded ? "Pennysia wallet" : "Solana wallet");

  return (
    <section className={styles["card"]} aria-label="Account credentials">
      <div className={styles["topRow"]}>
        <div className={styles["identity"]}>
          <Avatar address={connectedAddress} size={46} />
          <div className={styles["identityText"]}>
            <p className={styles["primaryLabel"]}>{label}</p>
            <div className={styles["metaRow"]}>
              <span className={cx(styles["pill"], styles["addrPill"])}>
                {shortAddress(connectedAddress)}
              </span>
              <span className={styles["pill"]}>{walletLabel}</span>
              {auth?.loginMethod ? (
                <span className={styles["pill"]}>Signed in with {auth.loginMethod}</span>
              ) : null}
              <span className={styles["pill"]}>Solana Mainnet</span>
            </div>
          </div>
        </div>
      </div>

      <div className={styles["actions"]}>
        <button
          type="button"
          className={cx(styles["actionBtn"], styles["actionPrimary"])}
          onClick={onDeposit}
        >
          Deposit
        </button>
        <button type="button" className={styles["actionBtn"]} onClick={onWithdraw}>
          Withdraw
        </button>
        <button type="button" className={styles["actionBtn"]} onClick={handleCopy}>
          {copied ? "Address copied" : "Copy address"}
        </button>
        <a
          href={`https://solscan.io/account/${encodeURIComponent(connectedAddress)}`}
          target="_blank"
          rel="noopener noreferrer"
          className={styles["actionLink"]}
        >
          Explorer ↗
        </a>
        {auth?.exportKey !== null && auth?.exportKey !== undefined ? (
          <button type="button" className={styles["actionBtn"]} onClick={onExportKey}>
            Export wallet (private key)
          </button>
        ) : null}
        <button
          type="button"
          className={cx(styles["actionBtn"], styles["actionDanger"])}
          onClick={onSignOut}
        >
          Sign out
        </button>
      </div>
    </section>
  );
}
