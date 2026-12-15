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

function BtnIcon({ path }: { readonly path: string }) {
  return (
    <svg
      className={styles["btnIcon"]}
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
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
  const hasExportKey = auth?.exportKey !== null && auth?.exportKey !== undefined;
  const metaParts = [
    walletLabel,
    auth?.loginMethod ? `Signed in with ${auth.loginMethod}` : null,
    "Solana Mainnet",
  ].filter((part): part is string => part !== null);

  return (
    <section className={styles["card"]} aria-label="Account credentials">
      <div className={styles["topRow"]}>
        <div className={styles["identity"]}>
          <span className={styles["avatarWrap"]} aria-hidden="true">
            <Avatar address={connectedAddress} size={52} />
          </span>
          <div className={styles["identityText"]}>
            <p className={styles["primaryLabel"]}>{label}</p>
            <div className={styles["metaRow"]}>
              <span className={styles["addrBadge"]}>{shortAddress(connectedAddress)}</span>
              <span className={styles["metaText"]}>{metaParts.join(" · ")}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          className={cx(styles["actionBtn"], styles["actionDanger"])}
          onClick={onSignOut}
        >
          <BtnIcon path="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
          <span>Sign out</span>
        </button>
      </div>

      <div className={styles["actions"]}>
        <button
          type="button"
          className={cx(styles["actionBtn"], styles["actionPrimary"])}
          onClick={onDeposit}
        >
          <BtnIcon path="M12 4v12M6 10l6 6 6-6M5 20h14" />
          <span>Deposit</span>
        </button>
        <button type="button" className={styles["actionBtn"]} onClick={onWithdraw}>
          <BtnIcon path="M12 16V4M6 10l6-6 6 6M5 20h14" />
          <span>Withdraw</span>
        </button>
        <button type="button" className={styles["actionBtn"]} onClick={handleCopy}>
          <BtnIcon
            path={
              copied
                ? "M20 6L9 17l-5-5"
                : "M9 9h10v10H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"
            }
          />
          <span>{copied ? "Address copied" : "Copy address"}</span>
        </button>
        <a
          href={`https://solscan.io/account/${encodeURIComponent(connectedAddress)}`}
          target="_blank"
          rel="noopener noreferrer"
          className={styles["actionLink"]}
        >
          <BtnIcon path="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
          <span>Explorer</span>
        </a>
        {hasExportKey ? (
          <button
            type="button"
            className={cx(styles["actionBtn"], styles["actionWide"])}
            onClick={onExportKey}
          >
            <BtnIcon path="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8Zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4" />
            <span>Export private key</span>
          </button>
        ) : null}
      </div>
    </section>
  );
}
