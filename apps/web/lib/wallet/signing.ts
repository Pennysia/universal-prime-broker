/**
 * Shared sign-only wallet types and byte-level verification helpers used by both Wallet Standard
 * (`store.ts`) and Privy (`privy-bridge.tsx`). Every check fails closed on modified messages or
 * invalid Ed25519 signatures.
 */
import { isOnCurve } from "@upb/core/contract/on-curve";
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import type { WalletAccount } from "@wallet-standard/base";
import { MAINNET } from "./discover";

export const SIGNATURE_BYTES = 64;

export type WalletErrorCode =
  | "not_connected"
  | "rejected"
  | "timeout"
  | "expired"
  | "changed"
  | "no_account"
  | "unsupported"
  | "failed";

export class WalletError extends Error {
  readonly code: WalletErrorCode;
  constructor(code: WalletErrorCode, message?: string) {
    super(message ?? `wallet: ${code}`);
    this.name = "WalletError";
    this.code = code;
  }
}

export interface SignTransactionItem {
  readonly wire: Uint8Array;
  readonly expiresAt: UnixMs;
}

/** What the order flow gets: an address and a way to sign. Never a way to send. */
export interface Signer {
  address: Wallet;
  signTransaction(transaction: Uint8Array, expiresAt: UnixMs): Promise<Uint8Array>;
  signMessage?(message: Uint8Array): Promise<Uint8Array>;
  signAllTransactions?(items: readonly SignTransactionItem[]): Promise<readonly Uint8Array[]>;
}

/** Connected wallet signer with full transaction, batch, and message signing. */
export interface WalletSigner extends Signer {
  signMessage(message: Uint8Array): Promise<Uint8Array>;
  signAllTransactions(items: readonly SignTransactionItem[]): Promise<readonly Uint8Array[]>;
}

export type WalletStatus = "disconnected" | "connecting" | "connected";

export interface WalletState {
  status: WalletStatus;
  name: string | null;
  address: Wallet | null;
  error: WalletErrorCode | null;
}

export interface WalletMemory {
  load(): string | null;
  save(name: string | null): void;
}

export const DISCONNECTED_STATE: WalletState = {
  status: "disconnected",
  name: null,
  address: null,
  error: null,
};

/** True for the errors wallets throw when the person declines. */
export function isUserRejection(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, name, message } = error as { code?: unknown; name?: unknown; message?: unknown };
  if (code === 4001) return true;
  const text = `${typeof name === "string" ? name : ""} ${typeof message === "string" ? message : ""}`;
  return /reject|declin|denied|cancel/i.test(text);
}

/** True when an error indicates the wallet does not support the requested signing method. */
export function isUnsupportedSignError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  const text = `${typeof name === "string" ? name : ""} ${typeof message === "string" ? message : ""}`;
  return /unsupported|not support|signMessage is not|feature.*not/i.test(text);
}

/** True when `a` and `b` carry identical bytes. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** True when `sig` is a non-zero 64-byte Ed25519 signature. */
export function isValidSignature(sig: unknown): sig is Uint8Array {
  return (
    sig instanceof Uint8Array && sig.length === SIGNATURE_BYTES && !sig.every((byte) => byte === 0)
  );
}

/** True when `signed` carries the same message as `sent` and a non-empty signature per slot. */
export function sameMessage(sent: Uint8Array, signed: Uint8Array): boolean {
  const count = sent[0];
  if (count === undefined || count === 0 || count > 127 || signed.length !== sent.length) {
    return false;
  }
  const messageAt = 1 + count * SIGNATURE_BYTES;
  if (signed[0] !== count) return false;
  for (let i = messageAt; i < sent.length; i += 1) if (signed[i] !== sent[i]) return false;
  for (let slot = 0; slot < count; slot += 1) {
    const from = 1 + slot * SIGNATURE_BYTES;
    if (signed.subarray(from, from + SIGNATURE_BYTES).every((byte) => byte === 0)) return false;
  }
  return true;
}

/** Signs transactions sequentially using `signOne`, preserving exact order. */
export async function signTransactionsSequentially(
  items: readonly SignTransactionItem[],
  signOne: (wire: Uint8Array, expiresAt: UnixMs) => Promise<Uint8Array>,
): Promise<readonly Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (const item of items) {
    out.push(await signOne(item.wire, item.expiresAt));
  }
  return out;
}

/** Maps any unknown signing failure into a closed WalletError code. */
export function mapSignError(error: unknown): WalletError {
  if (error instanceof WalletError) return error;
  if (isUserRejection(error)) return new WalletError("rejected");
  if (isUnsupportedSignError(error)) return new WalletError("unsupported");
  return new WalletError("failed");
}

/** Validates Wallet Standard batch transaction outputs against expected exact wire bytes. */
export function verifySignedBatch(
  items: readonly SignTransactionItem[],
  outputs: readonly { readonly signedTransaction?: unknown }[],
): readonly Uint8Array[] {
  if (!Array.isArray(outputs) || outputs.length !== items.length) {
    throw new WalletError("changed");
  }
  const signedList: Uint8Array[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const expectedWire = items[i]?.wire;
    const signed = outputs[i]?.signedTransaction;
    if (
      expectedWire === undefined ||
      !(signed instanceof Uint8Array) ||
      !sameMessage(expectedWire, signed)
    ) {
      throw new WalletError("changed");
    }
    signedList.push(signed);
  }
  return signedList;
}

/** Validates a Wallet Standard `signMessage` output and returns the 64-byte Ed25519 signature. */
export function verifySignedMessageOutput(
  message: Uint8Array,
  outputs: readonly { readonly signedMessage?: unknown; readonly signature?: unknown }[],
): Uint8Array {
  if (!Array.isArray(outputs) || outputs.length !== 1) throw new WalletError("changed");
  const out = outputs[0];
  if (out?.signedMessage instanceof Uint8Array && !sameBytes(message, out.signedMessage)) {
    throw new WalletError("changed");
  }
  if (!isValidSignature(out?.signature)) throw new WalletError("failed");
  return out.signature;
}

/** A signing account: on mainnet and on the curve (a program address can never sign). */
export function signingAccount(accounts: readonly WalletAccount[]): WalletAccount | null {
  for (const account of accounts) {
    const bytes = base58Decode(account.address);
    if (bytes === null || bytes.length !== 32 || !isOnCurve(bytes)) continue;
    if (account.chains.length > 0 && !account.chains.includes(MAINNET)) continue;
    return account;
  }
  return null;
}

export function connectErrorCode(error: unknown, silent: boolean): WalletErrorCode | null {
  if (silent) return null;
  if (error instanceof WalletError) return error.code;
  return isUserRejection(error) ? "rejected" : "failed";
}
