import type { Mint, TokenInfo } from "@upb/core/model/amount";
import type { TokenMarketData } from "../../lib/market/catalog";
import { shortAddress } from "../../lib/ui/links";
import type { TokenTier } from "./profile-types";

export const CATEGORY_DESCRIPTIONS: Readonly<Record<string, string>> = {
  token:
    "Core Solana ecosystem asset traded across major on-chain liquidity venues and market makers.",
  stablecoin:
    "Fiat-referenced Solana token used for settlement, liquidity quoting, and cash balances.",
  wrapped: "Wrapped or bridged asset bringing cross-chain exposure to Solana liquidity venues.",
  lst: "Liquid staking token representing staked SOL positions that accrue staking rewards over time.",
  meme: "Community-driven Solana token with high volatility; verify depth and slippage before sizing up.",
  stock: "Tokenized equity asset trading on Solana liquidity venues with on-chain settlement.",
  fund: "Fund and liquidity pool token representing a diversified on-chain strategy or LP vault.",
  commodity: "Tokenized commodity asset providing on-chain exposure backed by real-world reserves.",
};

export function marketRank(
  mint: string,
  tokens: readonly TokenInfo[],
  marketByMint: ReadonlyMap<string, TokenMarketData>,
): { readonly rank: number | null; readonly total: number } {
  const ranked = tokens
    .map((item) => ({ mint: item.mint, cap: marketByMint.get(item.mint)?.marketCapUsd ?? null }))
    .filter((entry): entry is { mint: Mint; cap: number } => entry.cap !== null && entry.cap > 0)
    .sort((a, b) => b.cap - a.cap);
  const idx = ranked.findIndex((entry) => entry.mint === mint);
  return { rank: idx >= 0 ? idx + 1 : null, total: tokens.length };
}

export function buildSafetyChecks(
  token: TokenInfo,
  tier: TokenTier,
): readonly { readonly label: string; readonly detail: string }[] {
  return [
    tier === "reviewed"
      ? {
          label: "Verified reviewed listing",
          detail: `Mint ${shortAddress(token.mint)} is verified in Pennysia's reviewed Solana token list.`,
        }
      : {
          label: "Solana ecosystem listing",
          detail: `Mint ${shortAddress(token.mint)} is indexed via CoinGecko's Solana ecosystem catalog.`,
        },
    {
      label: "On-chain minimum guard",
      detail: "Every swap appends a minimum-output check and simulates before you sign.",
    },
    {
      label: "No standing approvals",
      detail: "Each signature authorizes one exact transaction with zero delegate approvals.",
    },
    ...(token.referencePool === null
      ? []
      : [
          {
            label: "Pinned reference pool",
            detail: `Market comparison and fill reports reference pool ${shortAddress(token.referencePool)} on GeckoTerminal.`,
          },
        ]),
  ];
}
