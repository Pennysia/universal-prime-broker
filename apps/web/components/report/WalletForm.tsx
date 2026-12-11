"use client";

import type { Wallet } from "@upb/core/model/amount";
import { type FormEvent, useId, useState } from "react";
import { validateWallet, walletErrorLine } from "../../lib/report/wallet-input";
import { shortAddress } from "../../lib/ui/links";
import styles from "./WalletForm.module.css";

export interface WalletFormProps {
  /** Prefill: a connected wallet or the ?wallet= of the page. */
  initial?: string;
  /** Currently connected wallet address, if any, offered as a one-click fill shortcut. */
  connectedWallet?: Wallet | null;
  busy?: boolean;
  /** One line from the last attempt (e.g. the server refused). */
  error?: string | null;
  onSubmit: (wallet: Wallet) => void;
}

/** The wallet address and Run. Validation runs on submit; nothing is sent for a bad address. */
export function WalletForm({
  initial = "",
  connectedWallet = null,
  busy = false,
  error = null,
  onSubmit,
}: WalletFormProps) {
  const id = useId();
  const [text, setText] = useState(initial);
  const [invalid, setInvalid] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = validateWallet(text);
    if (!input.ok) {
      setInvalid(walletErrorLine(input.reason));
      return;
    }
    setInvalid(null);
    onSubmit(input.wallet);
  };

  const line = invalid ?? error;
  const showShortcut = connectedWallet !== null && text.trim() !== connectedWallet;
  return (
    <form className={styles["form"]} onSubmit={submit} noValidate>
      <div className={styles["labelRow"]}>
        <label className={styles["label"]} htmlFor={id}>
          Wallet
        </label>
        {showShortcut ? (
          <button
            type="button"
            className={styles["chip"]}
            onClick={() => {
              setText(connectedWallet);
              setInvalid(null);
            }}
          >
            Use connected wallet ({shortAddress(connectedWallet)})
          </button>
        ) : null}
      </div>
      <div className={styles["row"]}>
        <input
          id={id}
          className={styles["input"]}
          name="wallet"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Solana address"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={64}
          aria-invalid={invalid !== null}
          aria-describedby={line === null ? undefined : `${id}-error`}
        />
        <button className={styles["button"]} type="submit" disabled={busy}>
          {busy ? "Starting" : "Run report"}
        </button>
      </div>
      {line === null ? null : (
        <p id={`${id}-error`} className={styles["error"]} role="alert">
          {line}
        </p>
      )}
    </form>
  );
}
