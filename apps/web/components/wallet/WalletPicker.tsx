import { walletErrorLine } from "../../lib/wallet/copy";
import type { WalletErrorCode } from "../../lib/wallet/store";
import styles from "./Wallet.module.css";

export interface PickerWallet {
  name: string;
  /** A data: image (checked by safeIcon); null shows the initial. */
  icon: string | null;
}

export interface WalletPickerProps {
  wallets: readonly PickerWallet[];
  /** The wallet being connected, if any: every option waits. */
  connecting: string | null;
  /** The last connect error, shown below the options when present. */
  error?: WalletErrorCode | null;
  onPick: (name: string) => void;
  /** Cancels an in-flight connect attempt so a locked wallet cannot wedge the UI. */
  onCancel?: () => void;
}

/** Every usable Wallet Standard wallet, never just the first. */
export function WalletPicker({ wallets, connecting, error, onPick, onCancel }: WalletPickerProps) {
  const errorLine = error !== undefined && error !== null ? walletErrorLine(error) : null;
  if (wallets.length === 0) {
    return (
      <>
        <p className={styles["empty"]}>No Solana wallet found</p>
        {errorLine !== null ? (
          <p className={styles["error"]} role="alert">
            {errorLine}
          </p>
        ) : null}
      </>
    );
  }
  return (
    <>
      <ul className={styles["list"]} aria-label="Wallets">
        {wallets.map((wallet) => (
          <li key={wallet.name}>
            <button
              type="button"
              className={styles["option"]}
              disabled={connecting !== null}
              onClick={() => onPick(wallet.name)}
            >
              {wallet.icon === null ? (
                <span className={styles["fallback"]} aria-hidden="true">
                  {wallet.name.charAt(0).toUpperCase()}
                </span>
              ) : (
                // biome-ignore lint/performance/noImgElement: next/image sets inline styles, which the CSP and the rules forbid.
                <img className={styles["icon"]} src={wallet.icon} alt="" width={24} height={24} />
              )}
              <span>{connecting === wallet.name ? `${wallet.name}…` : wallet.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {connecting !== null && onCancel !== undefined ? (
        <button type="button" className={styles["button"]} onClick={onCancel}>
          Cancel
        </button>
      ) : null}
      {errorLine !== null ? (
        <p className={styles["error"]} role="alert">
          {errorLine}
        </p>
      ) : null}
    </>
  );
}
