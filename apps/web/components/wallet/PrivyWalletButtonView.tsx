"use client";

import Link from "next/link";
import type { HTMLAttributes, Ref } from "react";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import type { WalletState } from "../../lib/wallet/store";
import type { WalletAuth } from "../../lib/wallet/WalletProvider";
import { Avatar } from "./Avatar";
import styles from "./Wallet.module.css";

export interface PrivyWalletButtonViewProps {
  readonly state: WalletState;
  readonly auth: WalletAuth;
  readonly open: boolean;
  readonly copied: boolean;
  readonly anchorRef?: Ref<HTMLDivElement>;
  readonly anchorHoverProps?: Pick<
    HTMLAttributes<HTMLDivElement>,
    "onPointerEnter" | "onPointerLeave"
  >;
  readonly onToggle: () => void;
  readonly onClose: () => void;
  readonly onSignIn: () => void;
  readonly onCopy: (address: string) => void;
  readonly onDeposit?: () => void;
  readonly onWithdraw?: () => void;
  readonly onExportKey: () => void;
  readonly onSignOut: () => void;
}

/**
 * Privy sign-in controls:
 * - Signed out: primary "Sign in" button.
 * - Signed in: primary "Deposit" button + compact desktop Profile avatar link to `/profile`
 *   (hidden on mobile/tablet <= 1024px where the footer navbar already has the Profile tab).
 */
export function PrivyWalletButtonView(props: PrivyWalletButtonViewProps) {
  const { state, auth, onSignIn, onDeposit, onSignOut } = props;
  const address = state.status === "connected" ? state.address : null;

  if (address !== null) {
    return (
      <div className={styles["authRow"]}>
        {onDeposit !== undefined ? (
          <button type="button" className={styles["primaryButton"]} onClick={onDeposit}>
            Deposit
          </button>
        ) : null}
        <div className={cx(styles["anchor"], styles["profileAnchor"])}>
          <Link
            href="/profile"
            className={styles["avatarButton"]}
            aria-label={`Account ${shortAddress(address)}`}
            title="Profile & account"
            prefetch={false}
          >
            <Avatar address={address} size={30} />
          </Link>
        </div>
      </div>
    );
  }

  if (auth.signedIn) {
    return (
      <div className={styles["authRow"]}>
        <button type="button" className={styles["ghostButton"]} onClick={onSignOut}>
          Setting up wallet… · Sign out
        </button>
      </div>
    );
  }

  return (
    <div className={styles["authRow"]}>
      <button
        type="button"
        className={styles["primaryButton"]}
        disabled={auth.loading}
        onClick={onSignIn}
      >
        {auth.loading ? "Loading…" : "Sign in"}
      </button>
    </div>
  );
}
