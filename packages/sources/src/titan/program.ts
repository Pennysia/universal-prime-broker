/**
 * Titan Developers Portal constants, the Titan Exchange Router program id and SwapRouteV3's
 * native discriminator and layout (verified against Titan's official quote-swap reference and
 * live mainnet SwapRouteV3 transactions on 2026-12-11; see titan/NOTES.md).
 */
import { type Address, address } from "@solana/kit";
import { hexBytes } from "../instruction";
import type { PaceLimits } from "../pace";

export const TITAN_BASE_URL = "https://portal.api.titan.exchange";

/** Titan Exchange Router program (BPFLoaderUpgradeable; no on-chain Anchor IDL). */
export const TITAN_PROGRAM: Address = address("T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT");

/** Single-byte native discriminator for SwapRouteV3 (0x2a = 42). */
export const SWAP_ROUTE_V3 = hexBytes("2a");

/**
 * SwapRouteV3 flags byte (`data[1]`) for SPL token account input (`0x02`).
 * `0x00` pulls native lamports directly from `accounts[1]` (user) instead of spending the
 * guarded wSOL ATA at `accounts[3]` and is refused. Live-verify all flag bits with a key.
 */
export const SWAP_ROUTE_V3_SPL_FLAGS = 0x02;

/** SwapRouteV3 leading accounts observed on mainnet (2026-12-11). */
export const SWAP_ROUTE_V3_ACCOUNTS = {
  /** Fee/rent payer: must be the taker (no sponsor/relayer). */
  payer: 0,
  /** Swapping user: must be the taker. */
  user: 1,
  /** Router authority PDA. */
  authority: 2,
  /** Taker's input token account (wSOL ATA when selling SOL). */
  userSourceTokenAccount: 3,
  /** Taker's output token account (wSOL ATA when buying SOL with outputWsol=true). */
  userDestinationTokenAccount: 4,
  /** SPL Token program. */
  tokenProgram: 5,
  /** SPL Token-2022 program. */
  token2022Program: 6,
  /** System program. */
  systemProgram: 7,
  /** Associated Token Account program. */
  associatedTokenProgram: 8,
  /** Titan program sentinel observed across mainnet SwapRouteV3 transactions. */
  sentinel: 9,
  /** Client fee recipient (`TITAN_PROGRAM` sentinel when absent). */
  feeAccount: 10,
  /** Positive-slippage fee receiver (`TITAN_PROGRAM` sentinel when absent). */
  positiveSlippageFeeReceiver: 11,
  /** Minimum leading account count required for SwapRouteV3 header validation. */
  minLength: 12,
} as const;

/**
 * SwapRouteV3 leading data offsets: tag u8, flags u8, inAmount u64, out/min u64,
 * slippage u16, fee-mode/count u8, clientFeeRate u16 (centi-bps).
 */
export const SWAP_ROUTE_V3_DATA = {
  flags: 1,
  inAmount: 2,
  outOrMin: 10,
  slippageBps: 18,
  clientFeeRate: 21,
  minLength: 23,
} as const;

/**
 * Sandbox plan limit: 1 req/s (60 requests per rolling 60 s window across the organization).
 * Source: https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/plans-rate-limits-credits.md (2026-12-11).
 */
export const TITAN_PACE: Readonly<PaceLimits> = { intervalMs: 1_000, backOffMs: 10_000 };

/**
 * Transaction byte budget requested from Titan so our compute budget, ATA create, wSOL wrap,
 * 2x Lighthouse guards, tidy and tip still fit in a 1,232-byte v0 message. Unverified until live.
 */
export const TITAN_SIZE_CONSTRAINT = 880;
