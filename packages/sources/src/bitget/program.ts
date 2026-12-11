/**
 * Bitget Wallet Web3 Trading API (Instruction Mode, Solana) constants, router programs,
 * and allowlisted swap instruction layouts (bitget/NOTES.md, verified 2026-12-11).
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

export const BITGET_BASE_URL = "https://bopenapi.bgwapi.io";
export const BITGET_QUOTE_PATH = "/bgw-pro/swapx/pro/quote";
export const BITGET_SWAP_PATH = "/bgw-pro/swapx/pro/swap";
export const BITGET_CHAIN = "sol";

/** Route account ceiling so compute budget, setup/cleanup, Lighthouse guards and tip fit 1,232 B. */
export const BITGET_MAX_ACCOUNTS = 36;

/** Conservative 1 req/s ceiling (Bitget publishes no fixed ToB Web3 RPS); 10 s default 429 back-off. */
export const BITGET_PACE: Readonly<PaceLimits> = Object.freeze({
  intervalMs: 1_000,
  backOffMs: 10_000,
});

/**
 * Bitget Wallet Swap Router (appears in both Solana examples on
 * https://web3.bitget.com/en/docs/trading/instruction-mode, checked 2026-12-11).
 */
export const BITGET_SWAP_PROGRAM: Address = address("JUPSjgjMFjU4453KMgxhqVmzep6W352bQpE4RsNqXAx");

/**
 * Bitget Wallet Aggregator Router (`bgwaggregator` market, verified on Solana mainnet 2026-12-11).
 */
export const BITGET_AGGREGATOR_PROGRAM: Address = address(
  "s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC",
);

/** Helper programs discarded from `instructionLists` because our composer writes its own. */
export const BITGET_DISCARDABLE_PROGRAMS: ReadonlySet<Address> = new Set([
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  ATA_PROGRAM,
]);

/** sha256("global:shared_accounts_route_v2")[0..8]; matches Bitget docs Solana example (2026-12-11). */
export const SHARED_ACCOUNTS_ROUTE_V2 = hexBytes("d19853937cfed8e9");

/** sha256("global:route_v2")[0..8]; Jupiter v6 direct swap on BITGET_SWAP_PROGRAM. */
export const ROUTE_V2 = hexBytes("bb64facc31c4af14");

/** sha256("global:swap_spl_spl_v3")[0..8]; verified on mainnet tx 4N4S8ydDChWt... (2026-12-11). */
export const SWAP_SPL_SPL_V3 = hexBytes("4d639b2e421598ab");

/** sha256("global:swap_spl_white_v4")[0..8]; verified on mainnet tx 2LJ7GcAU7Zqp... (2026-12-11). */
export const SWAP_SPL_WHITE_V4 = hexBytes("9863aef360e0631a");

export type BitgetSwapKind = "jup_shared_v2" | "jup_route_v2" | "bgw_spl_v3" | "bgw_white_v4";

export interface BitgetSwapSpec {
  readonly kind: BitgetSwapKind;
  readonly program: Address;
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly takerIndices: readonly number[];
  readonly signerIndices: readonly number[];
  readonly optionalFeeAccountIndex: number | null;
  readonly sourceAccountIndex: number;
  readonly destinationAccountIndex: number;
  readonly optionalDestinationAccountIndex: number | null;
  readonly sourceMintIndex: number;
  readonly destinationMintIndex: number;
  readonly sourceTokenProgramIndex: number;
  readonly destinationTokenProgramIndex: number;
  readonly minAccounts: number;
  readonly inAmountOffset: number;
  readonly quotedOutOffset: number;
  /** `jup_*` carry slippageBps + platformFeeBps + positiveSlippageBps; `bgw_*` carry steps + trailing fees + trace_id. */
  readonly minDataLength: number;
}

export const BITGET_ALLOWED_SWAPS: readonly BitgetSwapSpec[] = Object.freeze([
  {
    kind: "jup_shared_v2",
    program: BITGET_SWAP_PROGRAM,
    name: "shared_accounts_route_v2",
    bytes: SHARED_ACCOUNTS_ROUTE_V2,
    takerIndices: [1],
    signerIndices: [1],
    optionalFeeAccountIndex: null,
    sourceAccountIndex: 2,
    destinationAccountIndex: 5,
    optionalDestinationAccountIndex: null,
    sourceMintIndex: 6,
    destinationMintIndex: 7,
    sourceTokenProgramIndex: 8,
    destinationTokenProgramIndex: 9,
    minAccounts: 10,
    inAmountOffset: 9,
    quotedOutOffset: 17,
    minDataLength: 35,
  },
  {
    kind: "jup_route_v2",
    program: BITGET_SWAP_PROGRAM,
    name: "route_v2",
    bytes: ROUTE_V2,
    takerIndices: [0],
    signerIndices: [0],
    optionalFeeAccountIndex: null,
    sourceAccountIndex: 1,
    destinationAccountIndex: 2,
    optionalDestinationAccountIndex: 7,
    sourceMintIndex: 3,
    destinationMintIndex: 4,
    sourceTokenProgramIndex: 5,
    destinationTokenProgramIndex: 6,
    minAccounts: 7,
    inAmountOffset: 8,
    quotedOutOffset: 16,
    minDataLength: 34,
  },
  {
    kind: "bgw_spl_v3",
    program: BITGET_AGGREGATOR_PROGRAM,
    name: "swap_spl_spl_v3",
    bytes: SWAP_SPL_SPL_V3,
    takerIndices: [1, 2, 3],
    signerIndices: [2],
    optionalFeeAccountIndex: null,
    sourceAccountIndex: 9,
    destinationAccountIndex: 10,
    optionalDestinationAccountIndex: null,
    sourceMintIndex: 5,
    destinationMintIndex: 6,
    sourceTokenProgramIndex: 7,
    destinationTokenProgramIndex: 8,
    minAccounts: 11,
    inAmountOffset: 9,
    quotedOutOffset: 17,
    minDataLength: 69,
  },
  {
    kind: "bgw_white_v4",
    program: BITGET_AGGREGATOR_PROGRAM,
    name: "swap_spl_white_v4",
    bytes: SWAP_SPL_WHITE_V4,
    takerIndices: [1, 2, 3],
    signerIndices: [2],
    optionalFeeAccountIndex: 4,
    sourceAccountIndex: 10,
    destinationAccountIndex: 11,
    optionalDestinationAccountIndex: null,
    sourceMintIndex: 6,
    destinationMintIndex: 7,
    sourceTokenProgramIndex: 8,
    destinationTokenProgramIndex: 9,
    minAccounts: 12,
    inAmountOffset: 9,
    quotedOutOffset: 17,
    minDataLength: 85,
  },
]);

export const JUP_SHARED_DATA = {
  slippageBps: 25,
  platformFeeBps: 27,
  positiveSlippageBps: 29,
} as const;

export const JUP_ROUTE_DATA = {
  slippageBps: 24,
  platformFeeBps: 26,
  positiveSlippageBps: 28,
} as const;

export const BGW_DATA = {
  minOut: 25,
} as const;
