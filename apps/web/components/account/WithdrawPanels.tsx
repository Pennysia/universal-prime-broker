"use client";

import { toDecimalString } from "@upb/core/decimal";
import { DASH } from "@upb/core/format";
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS, reviewedToken } from "@upb/core/tokens/reviewed";
import { useId } from "react";
import { cx } from "../../lib/ui/cx";
import { shortAddress, txUrl } from "../../lib/ui/links";
import { ExternalLink } from "../ui/ExternalLink";
import styles from "./Account.module.css";
import { parseBigIntString, SOL_DECIMALS, type WithdrawBuildWire } from "./account-api";

function tokenSymbolFor(mint: string): string {
  return reviewedToken(mint as Mint)?.symbol ?? shortAddress(mint);
}

function exactDecimal(raw: bigint | null, decimals: number): string {
  return raw === null ? DASH : toDecimalString(raw, decimals);
}

export interface WithdrawFormPanelProps {
  readonly selectedMint: string;
  readonly selectedToken: TokenInfo | null;
  readonly recipient: string;
  readonly amountText: string;
  readonly building: boolean;
  readonly canSubmit: boolean;
  readonly error: string | null;
  readonly onMintChange: (mint: string) => void;
  readonly onRecipientChange: (value: string) => void;
  readonly onAmountChange: (value: string) => void;
  readonly onCancel: () => void;
  readonly onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
}

/** Form step: token selector (REVIEWED_TOKENS), recipient address, and decimal amount input. */
export function WithdrawFormPanel(props: WithdrawFormPanelProps) {
  const tokenFieldId = useId();
  const recipientFieldId = useId();
  const amountFieldId = useId();
  return (
    <form className={styles["form"]} onSubmit={props.onSubmit} noValidate>
      <div className={styles["field"]}>
        <label htmlFor={tokenFieldId} className={styles["label"]}>
          Token
        </label>
        <select
          id={tokenFieldId}
          className={styles["select"]}
          value={props.selectedMint}
          disabled={props.building}
          onChange={(e) => props.onMintChange(e.target.value)}
        >
          {REVIEWED_TOKENS.map((token) => (
            <option key={token.mint} value={token.mint}>
              {token.symbol} — {token.name}
            </option>
          ))}
        </select>
      </div>

      <div className={styles["field"]}>
        <label htmlFor={recipientFieldId} className={styles["label"]}>
          Recipient Solana address
        </label>
        <input
          id={recipientFieldId}
          type="text"
          className={cx(styles["input"], styles["inputMono"])}
          placeholder="Enter destination Solana wallet address"
          autoComplete="off"
          spellCheck={false}
          value={props.recipient}
          disabled={props.building}
          onChange={(e) => props.onRecipientChange(e.target.value)}
        />
      </div>

      <div className={styles["field"]}>
        <label htmlFor={amountFieldId} className={styles["label"]}>
          Amount ({props.selectedToken?.symbol ?? "Token"})
        </label>
        <input
          id={amountFieldId}
          type="text"
          inputMode="decimal"
          className={styles["input"]}
          placeholder="0.00"
          autoComplete="off"
          value={props.amountText}
          disabled={props.building}
          onChange={(e) => props.onAmountChange(e.target.value)}
        />
      </div>

      {props.error !== null ? (
        <p className={styles["errorBox"]} role="alert">
          {props.error}
        </p>
      ) : null}

      <div className={styles["actions"]}>
        <button type="button" className={styles["ghostBtn"]} onClick={props.onCancel}>
          Cancel
        </button>
        <button
          type="submit"
          className={styles["primaryBtn"]}
          disabled={props.building || !props.canSubmit}
        >
          {props.building ? "Simulating…" : "Review withdrawal"}
        </button>
      </div>
    </form>
  );
}

export interface WithdrawReviewPanelProps {
  readonly ticket: WithdrawBuildWire;
  readonly signing: boolean;
  readonly error: string | null;
  readonly onBack: () => void;
  readonly onConfirm: () => void;
}

/** Verified withdrawal summary before wallet signing (amount, recipient, fee, ATA rent). */
export function WithdrawReviewPanel({
  ticket,
  signing,
  error,
  onBack,
  onConfirm,
}: WithdrawReviewPanelProps) {
  const { summary } = ticket;
  const amountRaw = parseBigIntString(summary.amount);
  const feeLamports = parseBigIntString(summary.estimatedFeeLamports);
  const rentLamports = parseBigIntString(summary.recipientRentLamports);
  const symbol = tokenSymbolFor(summary.mint);
  const showRent = summary.createRecipientAta || (rentLamports !== null && rentLamports > 0n);

  return (
    <>
      <dl className={styles["summaryList"]}>
        <div className={styles["summaryRow"]}>
          <dt>Amount</dt>
          <dd>
            {exactDecimal(amountRaw, summary.decimals)} {symbol}
          </dd>
        </div>
        <div className={styles["summaryRow"]}>
          <dt>Recipient</dt>
          <dd className={styles["monoAddress"]}>{summary.recipient}</dd>
        </div>
        <div className={styles["summaryRow"]}>
          <dt>Network fee</dt>
          <dd>{exactDecimal(feeLamports, SOL_DECIMALS)} SOL</dd>
        </div>
        {showRent ? (
          <div className={styles["summaryRow"]}>
            <dt>Recipient ATA creation rent</dt>
            <dd>{exactDecimal(rentLamports, SOL_DECIMALS)} SOL</dd>
          </div>
        ) : null}
      </dl>

      <p className={styles["securityNote"]}>
        Sign-only: your wallet signs these exact simulated bytes and never broadcasts directly.
        Pennysia verifies the signature before submitting to Solana.
      </p>

      {error !== null ? (
        <p className={styles["errorBox"]} role="alert">
          {error}
        </p>
      ) : null}

      <div className={styles["actions"]}>
        <button type="button" className={styles["ghostBtn"]} disabled={signing} onClick={onBack}>
          Back
        </button>
        <button
          type="button"
          className={styles["primaryBtn"]}
          disabled={signing}
          onClick={onConfirm}
        >
          {signing ? "Waiting for signature…" : "Sign & withdraw"}
        </button>
      </div>
    </>
  );
}

export interface WithdrawSubmittedPanelProps {
  readonly ticket: WithdrawBuildWire;
  readonly signature: string;
  readonly onDone: () => void;
}

/** Confirmed withdrawal panel with exact transaction signature and safe Solscan link. */
export function WithdrawSubmittedPanel({ ticket, signature, onDone }: WithdrawSubmittedPanelProps) {
  const { summary } = ticket;
  const amountRaw = parseBigIntString(summary.amount);
  const symbol = tokenSymbolFor(summary.mint);
  const solscanHref = txUrl(signature);

  return (
    <>
      <div className={styles["successBox"]} role="status">
        <p className={styles["successTitle"]}>Withdrawal submitted</p>
        <dl className={styles["summaryList"]}>
          <div className={styles["summaryRow"]}>
            <dt>Sent</dt>
            <dd>
              {exactDecimal(amountRaw, summary.decimals)} {symbol}
            </dd>
          </div>
          <div className={styles["summaryRow"]}>
            <dt>Recipient</dt>
            <dd className={styles["monoAddress"]}>{summary.recipient}</dd>
          </div>
          <div className={styles["summaryRow"]}>
            <dt>Signature</dt>
            <dd className={styles["monoAddress"]}>
              <ExternalLink href={solscanHref} title={signature}>
                {shortAddress(signature)} ↗
              </ExternalLink>
            </dd>
          </div>
        </dl>
      </div>

      <div className={styles["actions"]}>
        {solscanHref !== null ? (
          <ExternalLink href={solscanHref}>View on Solscan ↗</ExternalLink>
        ) : null}
        <button type="button" className={styles["primaryBtn"]} onClick={onDone}>
          Done
        </button>
      </div>
    </>
  );
}
