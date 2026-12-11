"use client";

import type { Wallet } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { Signer, WalletState } from "../../lib/wallet/store";
import { WalletContext } from "../../lib/wallet/WalletProvider";
import styles from "./Account.module.css";
import {
  buildWithdraw,
  parseWithdrawForm,
  signAndSubmitWithdraw,
  type WithdrawBuildWire,
} from "./account-api";
import { WithdrawFormPanel, WithdrawReviewPanel, WithdrawSubmittedPanel } from "./WithdrawPanels";

export type WithdrawStep =
  | { readonly kind: "form" }
  | { readonly kind: "building" }
  | {
      readonly kind: "review";
      readonly ticket: WithdrawBuildWire;
      readonly unsignedBytes: Uint8Array;
    }
  | {
      readonly kind: "signing";
      readonly ticket: WithdrawBuildWire;
      readonly unsignedBytes: Uint8Array;
    }
  | {
      readonly kind: "submitted";
      readonly ticket: WithdrawBuildWire;
      readonly signature: string;
    };

export interface WithdrawModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly walletAddress?: Wallet | null;
  readonly signerOverride?: Signer | null;
  readonly fetchFn?: typeof fetch;
  readonly initialStep?: WithdrawStep;
  readonly onSubmitted?: (signature: string) => void;
}

const DISCONNECTED: WalletState = {
  status: "disconnected",
  name: null,
  address: null,
  error: null,
};
const noSubscribe = () => () => {};
const getDisconnected = () => DISCONNECTED;

/** Accessible sign-only `<dialog>` modal for SOL & SPL withdrawals via `/api/v1/withdraw/{build,submit}`. */
export function WithdrawModal({
  open,
  onClose,
  walletAddress,
  signerOverride,
  fetchFn,
  initialStep,
  onSubmitted,
}: WithdrawModalProps) {
  const walletCtx = useContext(WalletContext);
  const liveWallet = useSyncExternalStore(
    walletCtx?.store.subscribe ?? noSubscribe,
    walletCtx?.store.get ?? getDisconnected,
    getDisconnected,
  );
  const activeWallet =
    walletAddress !== undefined
      ? walletAddress
      : liveWallet.status === "connected"
        ? liveWallet.address
        : null;

  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const titleId = useId();

  const [selectedMint, setSelectedMint] = useState<string>(REVIEWED_TOKENS[0]?.mint ?? "");
  const [recipient, setRecipient] = useState("");
  const [amountText, setAmountText] = useState("");
  const [step, setStep] = useState<WithdrawStep>(initialStep ?? { kind: "form" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!open || el === null) return;
    if (typeof el.showModal === "function") {
      try {
        if (!el.matches(":modal")) {
          if (el.open) el.close();
          el.showModal();
        }
      } catch {
        if (!el.open) el.showModal();
      }
    }
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      if (el.open && typeof el.close === "function") el.close();
    };
  }, [open]);

  if (!open) return null;

  const selectedToken = REVIEWED_TOKENS.find((t) => t.mint === selectedMint) ?? null;

  const handleClose = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStep(initialStep ?? { kind: "form" });
    setError(null);
    onClose();
  };

  const handleBuild = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const parsed = parseWithdrawForm({
      wallet: activeWallet,
      recipient,
      amountText,
      token: selectedToken,
    });
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setStep({ kind: "building" });
    try {
      const built = await buildWithdraw(parsed.value, fetchFn, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setStep({ kind: "review", ticket: built.ticket, unsignedBytes: built.unsignedBytes });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setStep({ kind: "form" });
      setError(err instanceof Error ? err.message : "Could not build withdrawal transaction.");
    }
  };

  const handleSignAndSubmit = async () => {
    if (step.kind !== "review") return;
    const signer =
      signerOverride !== undefined ? signerOverride : (walletCtx?.store.signer() ?? null);
    if (signer === null) {
      setError("Wallet is not connected to sign.");
      return;
    }
    setError(null);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const { ticket, unsignedBytes } = step;
    setStep({ kind: "signing", ticket, unsignedBytes });
    try {
      const submitted = await signAndSubmitWithdraw(
        { ticket, unsignedBytes, signer },
        fetchFn,
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      setStep({ kind: "submitted", ticket, signature: submitted.signature });
      onSubmitted?.(submitted.signature);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setStep({ kind: "review", ticket, unsignedBytes });
      setError(err instanceof Error ? err.message : "Withdrawal signing or submission failed.");
    }
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: native <dialog> handles Escape via onCancel; click dismisses on backdrop.
    <dialog
      ref={dialogRef}
      open
      aria-modal="true"
      aria-labelledby={titleId}
      className={styles["dialog"]}
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className={styles["panel"]}>
        <button type="button" className={styles["close"]} aria-label="Close" onClick={handleClose}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>

        <div>
          <h2 id={titleId} className={styles["title"]}>
            Withdraw funds
          </h2>
          <p className={styles["subtitle"]}>
            Server-simulated SOL or SPL transfer. Your wallet only signs the verified message.
          </p>
        </div>

        {step.kind === "form" || step.kind === "building" ? (
          <WithdrawFormPanel
            selectedMint={selectedMint}
            selectedToken={selectedToken}
            recipient={recipient}
            amountText={amountText}
            building={step.kind === "building"}
            canSubmit={activeWallet !== null}
            error={error}
            onMintChange={setSelectedMint}
            onRecipientChange={setRecipient}
            onAmountChange={setAmountText}
            onCancel={handleClose}
            onSubmit={(e) => void handleBuild(e)}
          />
        ) : step.kind === "review" || step.kind === "signing" ? (
          <WithdrawReviewPanel
            ticket={step.ticket}
            signing={step.kind === "signing"}
            error={error}
            onBack={() => {
              setError(null);
              setStep({ kind: "form" });
            }}
            onConfirm={() => void handleSignAndSubmit()}
          />
        ) : (
          <WithdrawSubmittedPanel
            ticket={step.ticket}
            signature={step.signature}
            onDone={handleClose}
          />
        )}
      </div>
    </dialog>
  );
}
