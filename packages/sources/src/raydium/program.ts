/**
 * Raydium Trade API: its hosts, the router program its transactions call and the one router
 * instruction we accept (see raydium/NOTES.md). The router is not an Anchor program and
 * publishes no IDL; its instruction layout is the one Raydium's published SDK encodes.
 */
import { type Address, address } from "@solana/kit";

export const RAYDIUM_BASE_URL = "https://transaction-v1.raydium.io";

/** Raydium's AMM routing program (raydium-sdk-V2 src/common/programId.ts `Router`). */
export const RAYDIUM_ROUTER: Address = address("routeUGWgWzqBWFcrCfv8tritsqukccJPu3q5GPP3xS");

/** Router instruction tag 0: swap base in (`insId` 0 in the SDK's swapBaseInAutoAccount). */
export const SWAP_BASE_IN = new Uint8Array([0]);

/** Router SOL wrap/close helper tags emitted when `wrapSol: true` (discarded by our decomposer). */
export const RAYDIUM_WRAP_SOL = { tag: 5, length: 9 } as const;
export const RAYDIUM_CLOSE_WSOL = { tag: 6, length: 1 } as const;

/** swap base in accounts by index (SDK order); per-hop accounts follow from index 7. */
export const SWAP_BASE_IN_ACCOUNTS = {
  tokenProgram: 0,
  token2022Program: 1,
  associatedTokenProgram: 2,
  systemProgram: 3,
  wallet: 4,
  inputAccount: 5,
  outputAccount: 6,
  /** First hop: its pool program, then its output account (the output account on the last hop). */
  firstHopProgram: 7,
  firstHopOutput: 8,
} as const;

/** Data: tag u8, amount_in u64, minimum_out u64, then one u128 price limit per CLMM hop. */
export const SWAP_BASE_IN_DATA = {
  amountIn: 1,
  minimumOut: 9,
  fixedLength: 17,
  priceLimitBytes: 16,
} as const;
