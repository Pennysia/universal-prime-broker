/**
 * Raptor's router program and the one instruction we accept from `/swap-instructions`, read
 * from the program's on-chain Anchor IDL ("raptor_v1", account
 * BCFHzqBw2QhHv9cBJx8akV4xsrKbzyXqVKfDFSt5PCkV, fetched 2026-12-11; see raptor/NOTES.md).
 */
import { type Address, address } from "@solana/kit";
import { hexBytes } from "../instruction";

export const RAPTOR_PROGRAM: Address = address("RaptorD5ojtsqDDtJeRsunPLg6GvLYNnwKJWxYE4m87");

/** sha256("global:swap")[0..8]: the IDL's `swap`. Its `jit_swap` (15f376681a9f75e1) must run
 * as the last top-level instruction, after which no guard can run, so it is never accepted. */
export const SWAP = hexBytes("f8c69e91e17587c8");

/** swap accounts by index (IDL order). An absent optional account is the program id. */
export const SWAP_ACCOUNTS = {
  payer: 0,
  sourceTokenAccount: 1,
  destinationTokenAccount: 2,
  sourceMint: 3,
  destinationMint: 4,
  /** Optional: receives a platform fee. Must be absent. */
  feeWallet: 5,
} as const;

export const RAPTOR_BASE_URL = "https://raptor.solanatracker.io";
