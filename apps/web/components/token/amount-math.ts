/**
 * Pure BigInt balance math and display helpers for the token product BuyBox.
 * Token quantities stay bigint end to end; number is only created at the USD estimate edge.
 */

import type { WalletBalances } from "@upb/core/contract/balances";
import { SOL_MINT, SOL_RESERVE_LAMPORTS } from "@upb/core/fees";
import { rawToUsd } from "@upb/core/format";
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import { TOKEN_CATEGORIES, type TokenCategoryMeta, tokenCategory } from "../../lib/market/catalog";

export const PCT_SHORTCUTS = [
  { pct: 25n, label: "25%" },
  { pct: 50n, label: "50%" },
  { pct: 75n, label: "75%" },
  { pct: 100n, label: "Max" },
] as const;

/** Wallet balance in raw units for `mint`; null when balances have not loaded yet. */
export function balanceForMint(balances: WalletBalances | null, mint: Mint): bigint | null {
  if (balances === null) return null;
  if (mint === SOL_MINT) return balances.lamports;
  return balances.tokens[mint] ?? 0n;
}

/**
 * Spendable raw balance for percentage shortcuts. When selling SOL, reserves
 * `SOL_RESERVE_LAMPORTS` (0.01 SOL) for fees and account rent.
 */
export function spendableBalance(balance: bigint | null, mint: Mint): bigint | null {
  if (balance === null) return null;
  if (mint === SOL_MINT) {
    return balance > SOL_RESERVE_LAMPORTS ? balance - SOL_RESERVE_LAMPORTS : 0n;
  }
  return balance > 0n ? balance : 0n;
}

/** Exact floor percentage of `maxRaw` in pure BigInt: never exceeds `maxRaw`. */
export function percentOfRaw(maxRaw: bigint, pct: bigint): bigint {
  if (maxRaw <= 0n || pct <= 0n) return 0n;
  if (pct >= 100n) return maxRaw;
  return (maxRaw * pct) / 100n;
}

/** Exact decimal input string for a raw token amount (no commas, no scientific notation). */
export function rawToInputText(raw: bigint, decimals: number): string {
  if (raw <= 0n) return "0";
  if (decimals <= 0) return raw.toString();
  const digits = raw.toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const frac = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return frac === "" ? whole : `${whole}.${frac}`;
}

/** Display-edge USD estimate from a raw amount and live USD price; null when unknown or zero. */
export function estimateUsd(
  raw: bigint | null,
  decimals: number,
  priceUsd: number | null,
): number | null {
  if (raw === null || raw <= 0n) return null;
  return rawToUsd(raw, decimals, priceUsd);
}

/** Default counter token for a token page: USDC for non-USDC tokens, SOL for USDC. */
export function counterTokenFor(
  token: TokenInfo,
  tokens: readonly TokenInfo[],
  preferredMint?: Mint | null,
): TokenInfo | null {
  if (preferredMint !== null && preferredMint !== undefined && preferredMint !== token.mint) {
    const exact = tokens.find((item) => item.mint === preferredMint);
    if (exact !== undefined) return exact;
  }
  const preferredSymbol = token.symbol === "USDC" ? "SOL" : "USDC";
  return (
    tokens.find((item) => item.symbol === preferredSymbol && item.mint !== token.mint) ??
    tokens.find((item) => item.mint !== token.mint) ??
    null
  );
}

const DEFAULT_CATEGORY: TokenCategoryMeta = {
  id: "token",
  slug: "token",
  label: "Token",
  about: "Crypto tokens, biggest first.",
};

const MAG7_STOCK_SYMBOLS: ReadonlySet<string> = new Set([
  "AAPLX",
  "MSFTX",
  "GOOGLX",
  "AMZNX",
  "NVDAX",
  "METAX",
  "TSLAX",
]);

export interface TokenBundleLink {
  readonly href: string;
  readonly label: string;
  readonly note: string;
}

/** Resolves a token's category metadata (label, slug, description) for breadcrumbs and facts. */
export function categoryMetaFor(symbol: string): TokenCategoryMeta {
  const id = tokenCategory(symbol);
  return TOKEN_CATEGORIES.find((cat) => cat.id === id) ?? DEFAULT_CATEGORY;
}

/** Resolves the right-column bundle CTA for non-stable categories with a matching basket anchor. */
export function bundleLinkFor(
  symbol: string,
  category: TokenCategoryMeta,
  categoryTokenCount: number,
): TokenBundleLink | null {
  if (category.id === "stable") return null;
  if (category.id === "stock" && MAG7_STOCK_SYMBOLS.has(symbol.toUpperCase())) {
    return {
      href: "/explore?tab=bundles#bundle-mag7",
      label: "Buy the Mag 7 bundle →",
      note: "all 7 Mag 7 tokenized stocks in one basket",
    };
  }
  if (categoryTokenCount < 2) return null;
  return {
    href: `/explore?tab=bundles#bundle-${category.id}`,
    label: `Buy the ${category.label} bundle →`,
    note: "the type's largest tokens in one approval",
  };
}
