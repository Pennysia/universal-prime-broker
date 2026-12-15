"use client";

import Link from "next/link";
import type { HTMLAttributes, Ref } from "react";
import { usePresence } from "../../lib/trade/use-popover";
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

/** Privy sign-in controls: Sign in when signed out, round Avatar + account menu when connected. */
export function PrivyWalletButtonView(props: PrivyWalletButtonViewProps) {
  const {
    state,
    auth,
    open,
    copied,
    anchorRef,
    anchorHoverProps,
    onToggle,
    onClose,
    onSignIn,
    onCopy,
    onDeposit,
    onWithdraw,
    onExportKey,
    onSignOut,
  } = props;
  const address = state.status === "connected" ? state.address : null;
  const presence = usePresence(open);

  if (address !== null) {
    return (
      <div className={styles["authRow"]}>
        {onDeposit !== undefined ? (
          <button type="button" className={styles["primaryButton"]} onClick={onDeposit}>
            Deposit
          </button>
        ) : null}
        <div ref={anchorRef} className={styles["anchor"]} {...anchorHoverProps}>
          <button
            type="button"
            className={styles["avatarButton"]}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`Account ${shortAddress(address)}`}
            onClick={onToggle}
          >
            <Avatar address={address} size={30} />
          </button>
          {presence.mounted ? (
            <div
              className={styles["panel"]}
              role="menu"
              aria-label="Account"
              data-dropdown="down"
              data-state={presence.state}
            >
              <div className={styles["accountHead"]}>
                <p className={styles["accountAddress"]}>{shortAddress(address)}</p>
                <p className={styles["accountMeta"]}>
                  {state.name ?? (auth.embedded ? "Pennysia wallet" : "Solana wallet")}
                </p>
              </div>
              <hr className={styles["divider"]} />
              <ul className={styles["list"]}>
                <li>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles["option"]}
                    onClick={() => onCopy(address)}
                  >
                    {copied ? "Address copied" : "Copy address"}
                  </button>
                </li>
                {onDeposit !== undefined ? (
                  <li>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles["option"]}
                      onClick={onDeposit}
                    >
                      Deposit
                    </button>
                  </li>
                ) : null}
                {onWithdraw !== undefined ? (
                  <li>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles["option"]}
                      onClick={onWithdraw}
                    >
                      Withdraw
                    </button>
                  </li>
                ) : null}
                <li>
                  <Link
                    role="menuitem"
                    className={styles["option"]}
                    href="/portfolio"
                    onClick={onClose}
                  >
                    Portfolio
                  </Link>
                </li>
                <li>
                  <Link
                    role="menuitem"
                    className={styles["option"]}
                    href={`/report?wallet=${encodeURIComponent(address)}`}
                    onClick={onClose}
                  >
                    Fill Report
                  </Link>
                </li>
                {auth.exportKey !== null ? (
                  <li>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles["option"]}
                      onClick={onExportKey}
                    >
                      Export wallet (private key)
                    </button>
                  </li>
                ) : null}
              </ul>
              <hr className={styles["divider"]} />
              <button
                type="button"
                role="menuitem"
                className={styles["option"]}
                onClick={onSignOut}
              >
                Sign out
              </button>
            </div>
          ) : null}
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
