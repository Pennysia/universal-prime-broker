"use client";

/**
 * 1-click Empty Token Account (ATA) rent reclaim card for `/profile`.
 * Scans connected wallet for zero-balance SPL/Token-2022 accounts via `/api/v1/reclaim/:wallet`
 * and recovers locked SOL rent via sign-only exact-bytes server build/submit.
 */
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import { formatAmount } from "@upb/core/format";
import { unixMs } from "@upb/core/model/amount";
import { useEffect, useState } from "react";
import { txUrl } from "../../lib/ui/links";
import { useWalletSigner } from "../../lib/wallet/WalletProvider";
import styles from "./RentReclaimCard.module.css";

interface ReclaimAccountItem {
  readonly ata: string;
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly program: "spl-token" | "token-2022";
  readonly lamports: string;
}

interface ReclaimScanPayload {
  readonly accounts: readonly ReclaimAccountItem[];
  readonly totalLamports: string;
  readonly maxPerTx: number;
}

type ReclaimPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "busy"; readonly label: string }
  | { readonly kind: "done"; readonly signature: string; readonly count: number }
  | { readonly kind: "error"; readonly message: string };

export interface RentReclaimCardProps {
  readonly wallet: string;
  readonly onReclaimed?: (() => void) | undefined;
  readonly fetchFn?: typeof fetch | undefined;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

function parseBigIntSafe(raw: string): bigint {
  return /^\d+$/.test(raw) ? BigInt(raw) : 0n;
}

/** Shows reclaimable empty SPL/Token-2022 rent when > 0 accounts exist; stays hidden when clean. */
export function RentReclaimCard({
  wallet,
  onReclaimed,
  fetchFn = defaultFetch,
}: RentReclaimCardProps) {
  const signer = useWalletSigner();
  const [scan, setScan] = useState<ReclaimScanPayload | null>(null);
  const [phase, setPhase] = useState<ReclaimPhase>({ kind: "idle" });
  const [scanNonce, setScanNonce] = useState(0);

  useEffect(() => {
    if (scanNonce < 0) return;
    setScan(null);
    setPhase({ kind: "idle" });
    const ctrl = new AbortController();
    void fetchFn(`/api/v1/reclaim/${encodeURIComponent(wallet)}`, {
      signal: ctrl.signal,
      headers: { accept: "application/json" },
    })
      .then(async (res) => (res.ok ? ((await res.json()) as ReclaimScanPayload) : null))
      .then((data) => {
        if (!ctrl.signal.aborted && data !== null) setScan(data);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [wallet, scanNonce, fetchFn]);

  if (scan === null || (scan.accounts.length === 0 && phase.kind !== "done")) {
    return null;
  }

  const totalLamports = parseBigIntSafe(scan.totalLamports);
  const batch = scan.accounts.slice(0, scan.maxPerTx || 16);
  const batchLamports = batch.reduce((acc, a) => acc + parseBigIntSafe(a.lamports), 0n);
  const solText = formatAmount(batchLamports > 0n ? batchLamports : totalLamports, 9);
  const busy = phase.kind === "busy";

  const handleReclaim = async () => {
    if (busy || signer === null || batch.length === 0) return;
    try {
      setPhase({ kind: "busy", label: "Building & simulating…" });
      const buildRes = await fetchFn("/api/v1/reclaim/build", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ wallet, atas: batch.map((a) => a.ata) }),
      });
      const built = (await buildRes.json()) as {
        ticketId?: string;
        transactionBase64?: string;
        expiresAt?: number;
        error?: { message?: string };
      };
      if (!buildRes.ok || !built.ticketId || !built.transactionBase64) {
        setPhase({
          kind: "error",
          message: built.error?.message ?? "Could not prepare rent reclaim transaction.",
        });
        return;
      }

      const wire = decodeBase64(built.transactionBase64);
      if (wire === null) {
        setPhase({ kind: "error", message: "Invalid transaction bytes from server." });
        return;
      }

      setPhase({ kind: "busy", label: "Waiting for wallet signature…" });
      const signed = await signer.signTransaction(
        wire,
        unixMs(built.expiresAt ?? Date.now() + 90_000),
      );

      setPhase({ kind: "busy", label: "Submitting to Solana…" });
      const subRes = await fetchFn("/api/v1/reclaim/submit", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          ticketId: built.ticketId,
          signedTransaction: encodeBase64(signed),
        }),
      });
      const sub = (await subRes.json()) as { signature?: string; error?: { message?: string } };
      if (!subRes.ok || !sub.signature) {
        setPhase({
          kind: "error",
          message: sub.error?.message ?? "Could not broadcast rent reclaim transaction.",
        });
        return;
      }

      setPhase({ kind: "done", signature: sub.signature, count: batch.length });
      setScanNonce((n) => n + 1);
      onReclaimed?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Rent reclaim cancelled.";
      setPhase({ kind: "error", message: msg });
    }
  };

  const shownSymbols = batch.slice(0, 6);
  const extraCount = batch.length - shownSymbols.length;

  return (
    <section className={styles["card"]} aria-label="Reclaim empty token account rent">
      <div className={styles["head"]}>
        <h3 className={styles["title"]}>Reclaimable SOL Rent</h3>
        {batch.length > 0 ? <span className={styles["pill"]}>+{solText} SOL</span> : null}
      </div>

      {batch.length > 0 ? (
        <>
          <p className={styles["desc"]}>
            {scan.accounts.length} empty token {scan.accounts.length === 1 ? "account" : "accounts"}{" "}
            holding refundable Solana rent. Closing them returns SOL directly to your wallet.
          </p>
          <div className={styles["symbols"]}>
            {shownSymbols.map((a) => (
              <span key={a.ata} className={styles["symChip"]}>
                {a.symbol}
              </span>
            ))}
            {extraCount > 0 ? <span className={styles["symChip"]}>+{extraCount} more</span> : null}
          </div>
          <button
            type="button"
            className={styles["cta"]}
            disabled={busy || signer === null}
            onClick={() => void handleReclaim()}
          >
            {busy
              ? phase.label
              : `Reclaim ~${solText} SOL (${batch.length} ${batch.length === 1 ? "account" : "accounts"})`}
          </button>
        </>
      ) : null}

      {phase.kind === "done" ? (
        <p className={styles["status"]} role="status">
          <span>
            Closed {phase.count} empty {phase.count === 1 ? "account" : "accounts"}!
          </span>
          {txUrl(phase.signature) ? (
            <a
              href={txUrl(phase.signature) ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["txLink"]}
            >
              Solscan ↗
            </a>
          ) : null}
        </p>
      ) : null}

      {phase.kind === "error" ? (
        <p className={styles["err"]} role="alert">
          {phase.message}
        </p>
      ) : null}
    </section>
  );
}
