"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePopover } from "../../lib/trade/use-popover";
import { shortAddress } from "../../lib/ui/links";
import type { WalletState } from "../../lib/wallet/store";
import {
  useWallet,
  useWalletAuth,
  useWalletStore,
  useWallets,
  type WalletAuth,
} from "../../lib/wallet/WalletProvider";
import { Avatar } from "./Avatar";
import styles from "./Wallet.module.css";
import { type PickerWallet, WalletPicker } from "./WalletPicker";

export interface WalletButtonViewProps {
  state: WalletState;
  wallets: readonly PickerWallet[];
  open: boolean;
  onToggle: () => void;
  onPick: (name: string) => void;
  onCancel?: () => void;
  onDisconnect: () => void;
}

/** Connect (opens the picker) or the connected address (opens Report and Disconnect). */
export function WalletButtonView(props: WalletButtonViewProps) {
  const { state, wallets, open, onToggle, onPick, onCancel, onDisconnect } = props;
  const connected = state.status === "connected" && state.address !== null;
  const connecting = state.status === "connecting" ? state.name : null;
  return (
    <div className={styles["anchor"]}>
      <button
        type="button"
        className={styles["button"]}
        aria-expanded={open}
        title={connected ? (state.name ?? undefined) : undefined}
        onClick={onToggle}
      >
        {connected && state.address !== null ? (
          <span className={styles["address"]}>{shortAddress(state.address)}</span>
        ) : connecting !== null ? (
          "Connecting…"
        ) : (
          "Connect"
        )}
      </button>
      {open ? (
        <div className={styles["panel"]}>
          {connected && state.address !== null ? (
            <ul className={styles["list"]}>
              <li>
                <Link
                  className={styles["option"]}
                  href={`/report?wallet=${encodeURIComponent(state.address)}`}
                >
                  Report
                </Link>
              </li>
              <li>
                <button type="button" className={styles["option"]} onClick={onDisconnect}>
                  Disconnect
                </button>
              </li>
            </ul>
          ) : (
            <WalletPicker
              wallets={wallets}
              connecting={connecting}
              error={state.error}
              onPick={onPick}
              {...(onCancel === undefined ? {} : { onCancel })}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}

export interface PrivyWalletButtonViewProps {
  readonly state: WalletState;
  readonly auth: WalletAuth;
  readonly open: boolean;
  readonly copied: boolean;
  readonly onToggle: () => void;
  readonly onClose: () => void;
  readonly onSignIn: () => void;
  readonly onCopy: (address: string) => void;
  readonly onExportKey: () => void;
  readonly onSignOut: () => void;
}

/** Privy sign-in controls: Log in / Sign up when signed out, round Avatar + account menu when connected. */
export function PrivyWalletButtonView(props: PrivyWalletButtonViewProps) {
  const { state, auth, open, copied, onToggle, onClose, onSignIn, onCopy, onExportKey, onSignOut } =
    props;
  const address = state.status === "connected" ? state.address : null;

  if (address !== null) {
    return (
      <div className={styles["anchor"]}>
        <button
          type="button"
          className={styles["avatarButton"]}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Account ${shortAddress(address)}`}
          onClick={onToggle}
        >
          <Avatar address={address} size={36} />
        </button>
        {open ? (
          <div className={styles["panel"]} role="menu" aria-label="Account">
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
            <button type="button" role="menuitem" className={styles["option"]} onClick={onSignOut}>
              Sign out
            </button>
          </div>
        ) : null}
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
        className={styles["ghostButton"]}
        disabled={auth.loading}
        onClick={onSignIn}
      >
        Log in
      </button>
      <button
        type="button"
        className={styles["primaryButton"]}
        disabled={auth.loading}
        onClick={onSignIn}
      >
        {auth.loading ? "Loading…" : "Sign up"}
      </button>
      {auth.authError !== null ? (
        <p className={styles["authStatus"]} role="status">
          {auth.authError}
        </p>
      ) : null}
    </div>
  );
}

/** The wallet button wired to either Privy sign-in or browser Wallet Standard discovery. */
export function WalletButton() {
  const store = useWalletStore();
  const state = useWallet();
  const wallets = useWallets();
  const auth = useWalletAuth();
  const popover = usePopover();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!popover.open) setCopied(false);
  }, [popover.open]);

  if (auth.mode === "privy") {
    return (
      <div ref={popover.ref}>
        <PrivyWalletButtonView
          state={state}
          auth={auth}
          open={popover.open}
          copied={copied}
          onToggle={popover.toggle}
          onClose={() => popover.setOpen(false)}
          onSignIn={() => auth.openSignIn?.()}
          onCopy={(address) => {
            void navigator.clipboard
              ?.writeText(address)
              .then(() => setCopied(true))
              .catch(() => undefined);
          }}
          onExportKey={() => {
            popover.setOpen(false);
            void auth.exportKey?.().catch(() => undefined);
          }}
          onSignOut={() => {
            popover.setOpen(false);
            store.disconnect();
          }}
        />
      </div>
    );
  }

  const onPick = (name: string) => {
    const target = wallets.find((wallet) => wallet.name === name);
    if (target === undefined) return;
    void store.connect(target).then(() => {
      if (store.get().status === "connected") popover.setOpen(false);
    });
  };

  return (
    <div ref={popover.ref}>
      <WalletButtonView
        state={state}
        wallets={wallets}
        open={popover.open}
        onToggle={popover.toggle}
        onPick={onPick}
        onCancel={() => store.cancelConnect()}
        onDisconnect={() => {
          store.disconnect();
          popover.setOpen(false);
        }}
      />
    </div>
  );
}
