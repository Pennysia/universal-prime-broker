/**
 * Binance Wallet Web3 Trading API constants and Solana router layout
 * (`BinAnceLh73MadMEF4zdi47Q3FN2kfMuQHG3fzuhhbs5`, inspected on Solana mainnet 2026-12-11;
 * see binance/NOTES.md).
 */
import { type Address, address } from "@solana/kit";
import { hexBytes } from "../instruction";
import type { PaceLimits } from "../pace";

export const BINANCE_BASE_URL = "https://web3.binance.com";
export const BINANCE_QUOTE_PATH = "/build/api/v1/dex/aggregator/quote";
export const BINANCE_SWAP_INSTRUCTION_PATH = "/build/api/v1/dex/aggregator/swap-instruction";
export const BINANCE_SOLANA_CHAIN_ID = "CT_501";

/** Documented `quoteId` TTL (30 s; binance/NOTES.md). */
export const BINANCE_QUOTE_TTL_MS = 30_000;

/** Per-endpoint default rate limit: 5 req/s (binance/NOTES.md). */
export const BINANCE_PACE: Readonly<PaceLimits> = { intervalMs: 200, backOffMs: 10_000 };

/** Binance's Solana aggregator router program (mainnet verified 2026-12-11). */
export const BINANCE_ROUTER_PROGRAM: Address = address(
  "BinAnceLh73MadMEF4zdi47Q3FN2kfMuQHG3fzuhhbs5",
);

/**
 * Verified composable inner DEX programs forwarded by `SwapWithPositiveSlippageV4` (`accounts[0]`),
 * keyed by Binance's `vendorName` (mainnet verified 2026-12-11; see binance/NOTES.md).
 * Any unlisted vendor or program (including `BINANCE_ROUTER_PROGRAM` itself) fails closed.
 */
export const BINANCE_INNER_PROGRAMS: Readonly<Record<string, Address>> = Object.freeze({
  Jupiter: address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"),
  LiquidMesh: address("HuTkmnrv4zPnArMqpbMbFhfwzTR7xfWQZHH1aQKzDKFZ"),
  DFlow: address("DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH"),
});

/** Returns the allowlisted inner DEX program for `vendorName`, or null when unreviewed. */
export function innerProgramForVendor(vendorName: string): Address | null {
  return Object.hasOwn(BINANCE_INNER_PROGRAMS, vendorName)
    ? (BINANCE_INNER_PROGRAMS[vendorName] ?? null)
    : null;
}

/**
 * Multi-hop SwapWithPositiveSlippageV4 instructions repeat shared accounts across inner DEX CPI
 * legs (mainnet txs regularly have 96-102 metas for ~55 unique keys). Bound metas to 256
 * (Solana v0 key-index space); compileV0 enforces the 256-key and 1,232-byte transaction limits.
 */
export const MAX_BINANCE_IX_ACCOUNTS = 256;

/** Allowed 1-byte swap discriminator: `SwapWithPositiveSlippageV4` (0x11). */
export const SWAP_WITH_POSITIVE_SLIPPAGE_V4 = hexBytes("11");

/** Discardable setup/cleanup 1-byte tags on BINANCE_ROUTER_PROGRAM (never in BINANCE_RULES). */
export const BATCH_CREATE_TOKEN_ACCOUNTS = hexBytes("07");
export const ROUTER_CLOSE_ACCOUNT = hexBytes("09");

/** Fixed leading account indices for `SwapWithPositiveSlippageV4` (mainnet verified 2026-12-11). */
export const BINANCE_SWAP_ACCOUNTS = {
  innerProgram: 0,
  taker: 1,
  sourceTokenAccount: 2,
  sourceMint: 3,
  sourceTokenProgram: 4,
  destinationTokenAccount: 5,
  destinationMint: 6,
  destinationTokenProgram: 7,
  collectionAccountA: 8,
  collectionAccountB: 9,
  systemProgram: 10,
  authority: 11,
  minLength: 12,
} as const;

/** Fixed leading byte offsets for `SwapWithPositiveSlippageV4` (mainnet verified 2026-12-11). */
export const BINANCE_SWAP_DATA = {
  discriminator: 0,
  orderId: 1,
  inAmount: 9,
  /** 4-byte fee/commission field (observed 0 on all fee-free mainnet swaps; must be 0). */
  feeFieldA: 17,
  expectOut: 21,
  /** 2-byte fee/commission field (observed 0 on all fee-free mainnet swaps; must be 0). */
  feeFieldB: 29,
  cpiDataLen: 31,
  cpiData: 35,
  minLength: 35,
} as const;
