/**
 * LiquidMesh Solana router constants, instruction layout, and pacing limits.
 * All addresses and endpoints verified 2026-12-11 (see NOTES.md).
 */
import { type Address, address } from "@solana/kit";
import { hexBytes } from "../instruction";
import type { PaceLimits } from "../pace";

export const LIQUIDMESH_BASE_URL = "https://api.liquidmesh.io";
export const LIQUIDMESH_QUOTE_PATH = "/v1/sol/quote";
export const LIQUIDMESH_SWAP_PATH = "/v1/sol/swap";

/** Official Solana router (docs.liquidmesh.io/docs/smart-contracts, 2026-12-11). */
export const LIQUIDMESH_ROUTER_PROGRAM: Address = address(
  "HuTkmnrv4zPnArMqpbMbFhfwzTR7xfWQZHH1aQKzDKFZ",
);

/** Shared ALT observed on mainnet swaps (slot 480183102, 2026-12-11); used when recomposing V1 as v0. */
export const LIQUIDMESH_SHARED_ALT: Address = address(
  "8yaum345f4TErAhc3i12KD4mSk2THggKNbqQRigwCree",
);

/** Individual tier default: 1 RPS per endpoint (docs.liquidmesh.io/docs/portal, 2026-12-11). */
export const LIQUIDMESH_PACE: Readonly<PaceLimits> = Object.freeze({
  intervalMs: 1_000,
  backOffMs: 10_000,
});

/** Anchor `global:swap` discriminator: sha256("global:swap")[0..8]. */
export const LIQUIDMESH_SWAP_DISCRIMINATOR: Uint8Array = hexBytes("f8c69e91e17587c8");

/** Leading byte offsets in `swap` instruction data (verified on mainnet 2026-12-11). */
export const SWAP_DATA = Object.freeze({
  amountIn: 8,
  expectAmountOut: 16,
  minReturn: 24,
  minLength: 32,
});

/** Leading account indices in `swap` instruction (verified on mainnet 2026-12-11). */
export const SWAP_ACCOUNTS = Object.freeze({
  taker: 0,
  inputMint: 1,
  outputMint: 2,
  authority: 3,
  commissionRecipient: 4,
  posSlippageRecipient: 5,
  inputTokenProgram: 6,
  outputTokenProgram: 7,
  ataProgram: 8,
  systemProgram: 9,
  eventAuthority: 10,
  routerProgram: 11,
  sourceAccount: 12,
  destinationAccount: 13,
  minCount: 14,
});

/** Max wire bytes: 1,232 for v0 (MTU packet limit), 4,096 for V1 (SIMD-0385 / SIMD-0296). */
export const MAX_V0_TRANSACTION_BYTES = 1_232;
export const MAX_V1_TRANSACTION_BYTES = 4_096;
/** SIMD-0385 V1 structural limits: at most 64 static accounts and 64 instructions. */
export const MAX_V1_ACCOUNTS = 64;
export const MAX_V1_INSTRUCTIONS = 64;

/** Max length of optional opaque `extraInfo` JSON string echoed back in `swapInfo`. */
export const MAX_EXTRA_INFO_BYTES = 4_096;

/**
 * Known DEX names from `FullSupportedDexList` (reference/quote-3, 2026-12-11) mapped to their
 * Solana program ids so `venueLabel` uses our canonical venue names.
 */
export const LIQUIDMESH_DEX_PROGRAMS: ReadonlyMap<string, Address> = new Map(
  (
    [
      ["RaydiumSwap", "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8"],
      ["RaydiumClmmV2", "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK"],
      ["RaydiumCpmm", "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C"],
      ["RaydiumLaunchlab", "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj"],
      ["MeteoraDlmm", "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo"],
      ["MeteoraDammV2", "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG"],
      ["MeteoraDbc", "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN"],
      ["WhirlpoolV2", "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc"],
      ["Pumpfun", "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P"],
      ["Pumpswap", "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA"],
    ] as const
  ).map(([name, id]) => [name, address(id)]),
);
