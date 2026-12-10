/**
 * The wallet swap parser (design 5.3), pure. From one getTransaction(jsonParsed) result and a
 * wallet: only a successful transaction the wallet signed can be its swap; the fee counts only
 * when the wallet paid it (H5); balances are summed by account index and owner with wSOL merged
 * into SOL (H6); tips, third-party transfers and rent are taken out of the SOL leg and listed
 * as fee lines (C5, C6). A swap then has exactly one mint out and one mint in.
 */
import type { Address } from "@solana/kit";
import { type Mint, type Raw, raw, type UnixMs } from "@upb/core/model/amount";
import type { FeeKind, FeeLine } from "@upb/core/model/fees";
import type { SkipReason } from "@upb/core/model/report";
import { solOutsideSwap } from "../balance/delivered";
import { ownerDeltas } from "../balance/deltas";
import { rentEvents } from "../balance/rent";
import { feeTransfers } from "../balance/transfers";
import { SOL_DECIMALS, WSOL_MINT } from "../constants";
import type { ParsedTx } from "../types";

/** Lamports per signature (the base fee); the rest of meta.fee is the priority fee. */
export const LAMPORTS_PER_SIGNATURE = 5_000n;

export interface SwapLeg {
  mint: Mint;
  raw: Raw;
  /** From the transaction's token balances (9 for SOL); null if no balance row names it. */
  decimals: number | null;
}

export interface WalletSwap {
  signature: string;
  slot: bigint;
  blockTime: UnixMs | null;
  wallet: Address;
  /** What went into the swap path (SOL net of fee, tips, third-party transfers and rent). */
  sell: SwapLeg;
  /** What the swap delivered, gross. */
  buy: SwapLeg;
  fees: FeeLine[];
  /** True when another account paid the network fee. */
  sponsored: boolean;
}

export type WalletSwapResult = { ok: true; swap: WalletSwap } | { ok: false; skip: SkipReason };

function solLine(kind: FeeKind, amount: bigint, payer: "wallet" | "other", to: string | null) {
  const line: FeeLine = {
    kind,
    amount: { mint: WSOL_MINT, raw: raw(amount) },
    basis: "exact",
    payer,
    recoverable: kind === "account_rent",
    to,
  };
  return line;
}

/** Fee lines from the landed transaction; only `payer: "wallet"` lines count toward net. */
export function feeLines(tx: ParsedTx, wallet: Address): FeeLine[] {
  const lines: FeeLine[] = [];
  const fee = tx.balances.fee;
  if (fee !== null) {
    const payer = tx.feePayer === wallet ? "wallet" : "other";
    const signatures = BigInt(Math.max(1, tx.signers.length));
    const full = LAMPORTS_PER_SIGNATURE * signatures;
    let base = full;
    if (fee < full) base = fee;
    lines.push(solLine("base", base, payer, null));
    if (fee > base) lines.push(solLine("priority", fee - base, payer, null));
  }
  for (const t of feeTransfers(tx.balances, wallet, tx.instructions, tx.inner)) {
    lines.push(solLine(t.kind, t.lamports, "wallet", t.to));
  }
  for (const e of rentEvents(tx.balances, tx.instructions, tx.inner)) {
    if (e.kind === "opened" && e.counterparty === wallet) {
      lines.push(solLine("account_rent", e.lamports, "wallet", e.account));
    }
  }
  return lines;
}

function decimalsOf(tx: ParsedTx, mint: Mint): number | null {
  if (mint === WSOL_MINT) return SOL_DECIMALS;
  const row = [...tx.balances.preTokens, ...tx.balances.postTokens].find((b) => b.mint === mint);
  return row?.decimals ?? null;
}

export function parseWalletSwap(tx: ParsedTx, wallet: Address): WalletSwapResult {
  if (tx.failed) return { ok: false, skip: "failed_tx" };
  if (!tx.signers.includes(wallet)) return { ok: false, skip: "not_signer" };
  const deltas = ownerDeltas(tx.balances, wallet);
  const outside = solOutsideSwap(tx, wallet);
  // The wallet paid a fee the node did not report: its SOL leg cannot be read exactly.
  if (outside === null) return { ok: false, skip: "amount_unsafe" };
  const sol = (deltas.get(WSOL_MINT) ?? 0n) + outside;
  if (sol === 0n) deltas.delete(WSOL_MINT);
  else deltas.set(WSOL_MINT, sol);
  const outs = [...deltas].filter(([, d]) => d < 0n);
  const ins = [...deltas].filter(([, d]) => d > 0n);
  if (outs.length === 0 && ins.length === 0) return { ok: false, skip: "no_change" };
  if (outs.length > 1 || ins.length > 1) return { ok: false, skip: "multi_leg" };
  const [out] = outs;
  const [got] = ins;
  if (out === undefined || got === undefined) return { ok: false, skip: "transfer" };
  return {
    ok: true,
    swap: {
      signature: tx.signature,
      slot: tx.slot,
      blockTime: tx.blockTime,
      wallet,
      sell: { mint: out[0], raw: raw(-out[1]), decimals: decimalsOf(tx, out[0]) },
      buy: { mint: got[0], raw: raw(got[1]), decimals: decimalsOf(tx, got[0]) },
      fees: feeLines(tx, wallet),
      sponsored: tx.feePayer !== wallet,
    },
  };
}
