"use client";

import Link from "next/link";
import { usePopover } from "../../lib/trade/use-popover";
import { shortAddress } from "../../lib/ui/links";
import type { WalletState } from "../../lib/wallet/store";
import { useWallet, useWalletStore, useWallets } from "../../lib/wallet/WalletProvider";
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

/** The wallet button wired to the page's wallet store and Wallet Standard discovery. */
export function WalletButton() {
  const store = useWalletStore();
  const state = useWallet();
  const wallets = useWallets();
  const popover = usePopover();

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
