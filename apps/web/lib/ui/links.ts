/**
 * Outbound links: the explorer for transactions, accounts and tokens, and GeckoTerminal for
 * pools. Each builder checks its input first and returns null for anything that is not a
 * Solana signature or address, so no text from a response is ever pasted into a URL.
 */
import { isAddress } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";

export const EXPLORER = "https://solscan.io";
export const GECKOTERMINAL = "https://www.geckoterminal.com";

/** A transaction signature: base58 for exactly 64 bytes. */
export function isSignature(text: string): boolean {
  if (text.length < 64 || text.length > 88) return false;
  return base58Decode(text)?.length === 64;
}

export function txUrl(signature: string): string | null {
  return isSignature(signature) ? `${EXPLORER}/tx/${signature}` : null;
}

export function accountUrl(address: string): string | null {
  return isAddress(address) ? `${EXPLORER}/account/${address}` : null;
}

export function tokenUrl(mint: string): string | null {
  return isAddress(mint) ? `${EXPLORER}/token/${mint}` : null;
}

/** The pool's GeckoTerminal page: where a report reference came from. */
export function poolUrl(pool: string): string | null {
  return isAddress(pool) ? `${GECKOTERMINAL}/solana/pools/${pool}` : null;
}

/** "So11…1112" (or "So1111…111112" with edge = 6): an address shortened for display. */
export function shortAddress(text: string, edge = 4): string {
  return text.length <= edge * 2 + 2 ? text : `${text.slice(0, edge)}…${text.slice(-edge)}`;
}

/** True for an absolute https URL with no credentials. */
export function isSafeHref(href: string): boolean {
  try {
    const url = new URL(href);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}
