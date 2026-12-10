/** The wallet field of the report form: any Solana address (a report only reads). */
import { isAddress, type Wallet, wallet } from "@upb/core/model/amount";

export type WalletInputError = "empty" | "characters" | "length" | "address";

export type WalletInput = { ok: true; wallet: Wallet } | { ok: false; reason: WalletInputError };

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

export function validateWallet(text: string): WalletInput {
  const value = text.trim();
  if (value === "") return { ok: false, reason: "empty" };
  if (!BASE58.test(value)) return { ok: false, reason: "characters" };
  if (value.length < 32 || value.length > 44) return { ok: false, reason: "length" };
  if (!isAddress(value)) return { ok: false, reason: "address" };
  return { ok: true, wallet: wallet(value) };
}

export function walletErrorLine(reason: WalletInputError): string {
  switch (reason) {
    case "empty":
      return "Enter a wallet address.";
    case "characters":
      return "Not a Solana address: invalid characters.";
    case "length":
      return "Not a Solana address: wrong length.";
    case "address":
      return "Not a Solana address.";
  }
}
