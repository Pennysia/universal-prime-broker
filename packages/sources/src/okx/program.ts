/**
 * OKX DEX (Onchain OS Classic Swap v6) constants and on-chain Anchor IDL layout for Solana
 * (`proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u`, IDL account
 * `8wXL8gQduvMr6pmzhJnbUqsnnegJnmnPiZVPzehLjoeT`, read 2026-12-11; see okx/NOTES.md).
 */
import { type Address, address } from "@solana/kit";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import { hexBytes } from "../instruction";
import type { PaceLimits } from "../pace";

export const OKX_BASE_URL = "https://web3.okx.com";
export const OKX_QUOTE_PATH = "/api/v6/dex/aggregator/quote";
export const OKX_SWAP_INSTRUCTION_PATH = "/api/v6/dex/aggregator/swap-instruction";
export const OKX_SOLANA_CHAIN_INDEX = "501";

/** Account cap requested from OKX so our budget, guards and tip fit in 1,232 bytes. */
export const OKX_MAX_ACCOUNTS = 36;

/** Trial tier default limit: 1 req/s shared across quote and swap-instruction (okx/NOTES.md). */
export const OKX_PACE: Readonly<PaceLimits> = { intervalMs: 1_000, backOffMs: 10_000 };

/** Official OKX DEX Router on Solana (dex-smart-contract, verified 2026-12-11). */
export const OKX_ROUTER_PROGRAM: Address = address("proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u");

/** On-chain Anchor IDL account for OKX_ROUTER_PROGRAM (read 2026-12-11). */
export const OKX_IDL_ACCOUNT: Address = address("8wXL8gQduvMr6pmzhJnbUqsnnegJnmnPiZVPzehLjoeT");

export type OkxFeeKind = "none" | "tob" | "tob_enhanced" | "tob_v2" | "tob_v3";

export interface OkxSwapSpec {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly feeKind: OkxFeeKind;
  readonly minAccounts: number;
  /** Fixed account indices that must equal OKX_ROUTER_PROGRAM (Anchor Option::None) when fee-free. */
  readonly feeAccountIndices: readonly number[];
}

/**
 * The six direct exact-in swap instructions we allow from OKX_ROUTER_PROGRAM.
 * Excluded on purpose: claim*, create_*, *_token_ledger*, *_with_receiver*, wrap_unwrap*, swap_toc*.
 */
export const OKX_ALLOWED_SWAPS: readonly OkxSwapSpec[] = Object.freeze([
  {
    name: "swap",
    bytes: hexBytes("f8c69e91e17587c8"),
    feeKind: "none",
    minAccounts: 7,
    feeAccountIndices: [],
  },
  {
    name: "proxy_swap",
    bytes: hexBytes("132c829448382cee"),
    feeKind: "none",
    minAccounts: 14,
    feeAccountIndices: [],
  },
  {
    name: "swap_tob",
    bytes: hexBytes("aa2955b184501f35"),
    feeKind: "tob",
    minAccounts: 16,
    feeAccountIndices: [5, 6],
  },
  {
    name: "swap_tob_enhanced",
    bytes: hexBytes("be9ca9b0959aa16c"),
    feeKind: "tob_enhanced",
    minAccounts: 16,
    feeAccountIndices: [5, 6],
  },
  {
    name: "swap_tob_v2",
    bytes: hexBytes("4801d7f2084b36d8"),
    feeKind: "tob_v2",
    minAccounts: 17,
    feeAccountIndices: [5, 6, 7],
  },
  {
    name: "swap_tob_v3",
    bytes: hexBytes("0ebf2cf68ee1e09d"),
    feeKind: "tob_v3",
    minAccounts: 14,
    feeAccountIndices: [],
  },
]);

/** Common account indices 0..4 across all six allowed swap instructions (IDL order). */
export const OKX_SWAP_ACCOUNTS = {
  payer: 0,
  sourceTokenAccount: 1,
  destinationTokenAccount: 2,
  sourceMint: 3,
  destinationMint: 4,
} as const;

/** Leading SwapArgs byte offsets after the 8-byte Anchor discriminator (IDL order). */
export const OKX_SWAP_DATA = {
  orderId: 8,
  amountIn: 16,
  expectAmountOut: 24,
  slippageBps: 32,
  routesLen: 34,
  /** Discriminator + order_id + amount_in + expect_amount_out + slippage + routes vec len. */
  minLength: 38,
} as const;

/**
 * Helper programs OKX may emit in `instructionLists` for setup/cleanup/compute-budget,
 * which our parser discards so the composer writes its own.
 */
export const OKX_DISCARDABLE_PROGRAMS: ReadonlySet<Address> = new Set([
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  ATA_PROGRAM,
]);

/**
 * Router-owned setup helpers OKX may emit before the swap (discarded because our composer
 * creates the taker's ATAs). Excludes create_ata_with_close_authority, token-ledger, claim,
 * and wrap_unwrap instructions, which are refused.
 */
export const OKX_DISCARDABLE_ROUTER_DISCS: readonly Uint8Array[] = Object.freeze([
  hexBytes("93f17b64f484ae76"), // create_token_account
  hexBytes("7dbfef8c420809e4"), // create_token_account_with_seed
]);
