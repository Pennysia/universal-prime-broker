"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { shortAddress } from "../../lib/ui/links";
import type { WalletState } from "../../lib/wallet/store";
import {
  useWallet,
  useWalletAuth,
  useWalletStore,
  useWallets,
} from "../../lib/wallet/WalletProvider";
import { DepositModal } from "../account/DepositModal";
import { useDeposit } from "../account/DepositProvider";
import { WithdrawModal } from "../account/WithdrawModal";
import { PrivyWalletButtonView } from "./PrivyWalletButtonView";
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
  const presence = usePresence(open);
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
      {presence.mounted ? (
        <div className={styles["panel"]} data-dropdown="down" data-state={presence.state}>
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

/** The wallet button wired to either Privy sign-in or browser Wallet Standard discovery. */
export function WalletButton() {
  const store = useWalletStore();
  const state = useWallet();
  const wallets = useWallets();
  const auth = useWalletAuth();
  const openSharedDeposit = useDeposit();
  const popover = usePopover({ hover: true });
  const [copied, setCopied] = useState(false);
  const [depositOpen, setDepositOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  useEffect(() => {
    if (!popover.open) setCopied(false);
  }, [popover.open]);

  if (auth.mode === "privy") {
    const isConnected = state.status === "connected" && state.address !== null;
    return (
      <>
        <PrivyWalletButtonView
          state={state}
          auth={auth}
          open={popover.open}
          copied={copied}
          anchorRef={popover.ref}
          {...(isConnected ? { anchorHoverProps: popover.hoverProps } : {})}
          onToggle={popover.toggle}
          onClose={() => popover.setOpen(false)}
          onSignIn={() => auth.openSignIn?.()}
          onCopy={(address) => {
            void navigator.clipboard
              ?.writeText(address)
              .then(() => setCopied(true))
              .catch(() => undefined);
          }}
          onDeposit={() => {
            popover.setOpen(false);
            if (openSharedDeposit !== null) openSharedDeposit();
            else setDepositOpen(true);
          }}
          onWithdraw={() => {
            popover.setOpen(false);
            setWithdrawOpen(true);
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
        {isConnected && state.address !== null ? (
          <>
            {openSharedDeposit === null ? (
              <DepositModal
                open={depositOpen}
                address={state.address}
                onClose={() => setDepositOpen(false)}
              />
            ) : null}
            <WithdrawModal open={withdrawOpen} onClose={() => setWithdrawOpen(false)} />
          </>
        ) : null}
      </>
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
