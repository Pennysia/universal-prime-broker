/**
 * Solana contracts shared by the read, tx and send code and by the providers (lead-owned).
 * Every amount is a bigint; every failure of an Rpc method is thrown as an ApiError
 * (upstream_unavailable, budget_exhausted or simulation_unavailable), never returned as zero.
 */
import type { Address } from "@solana/kit";
import type { Lamports, Mint, Raw, UnixMs } from "@upb/core/model/amount";

export type { Address };

export type AccountRole = "r" | "w" | "rs" | "ws";

export interface Ix {
  programAddress: Address;
  accounts: { address: Address; role: AccountRole }[];
  data: Uint8Array;
}

/** A program a provider may put in the swap slot, with the instructions allowed (H12). */
export interface SwapProgramRule {
  program: Address;
  label: string;
  /** Anchor 8-byte discriminators or native tags, each with where it was verified. */
  discriminators: { bytes: Uint8Array; name: string; source: string }[];
  /** Default "atomic" (same-tx swap); "escrow" for on-chain async intent escrows (e.g. 1inch Fusion). */
  settlement?: "atomic" | "escrow";
}

/** On-chain async escrow metadata when a swap locks input into a deterministic escrow PDA. */
export interface EscrowSettlement {
  readonly kind: "escrow";
  readonly escrowAccount: Address;
  readonly escrowSourceAta: Address;
  readonly orderHash: string;
  readonly expirationTimeSec: number;
  readonly dstAssetIsNative: boolean;
}

/**
 * Bounded (<= 1.00%) protocol/provider fee transfer composed alongside the swap instruction.
 * Verified statically by checkPolicy (static recipient, exact amount, zero standing approvals).
 */
export interface ProtocolFeeTransfer {
  /**
   * - "input_sol": System Transfer from wallet (reduces wSOL wrap by `amount`).
   * - "input_token": SPL Transfer/TransferChecked from `accounts.input` before swap.
   * - "output_token": SPL Transfer/TransferChecked from `accounts.output` after swap, before output guard.
   */
  readonly kind: "input_sol" | "input_token" | "output_token";
  readonly destination: Address;
  readonly amount: Raw;
  /** Token program for token transfers (SPL Token or Token-2022). */
  readonly tokenProgram?: Address;
  /** Present when using TransferChecked (required for Token-2022 or LI.FI-style checked transfers). */
  readonly mint?: Mint;
  readonly decimals?: number;
}

/** What a provider hands the composer: exactly one swap instruction and its context. */
export interface SwapParts {
  /** Provider setup and cleanup are discarded; we compose our own. */
  swap: Ix;
  /** Contents are resolved from the chain by us. */
  lookupTables: Address[];
  quotedOut: Raw;
  /** Must be ≥ our floor, else offer_unavailable. */
  providerMin: Raw;
  cuHint: number | null;
  /** Must be our input ATA (the wSOL ATA when selling SOL). */
  sourceAccount: Address;
  /** Must be our output ATA (the wSOL ATA when buying SOL). */
  destinationAccount: Address;
  /** Present only for async on-chain escrow intent swaps (omitted for synchronous atomic swaps). */
  settlement?: EscrowSettlement;
  /** Optional bounded (<= 1.00%) protocol fee transfer declared by the provider. */
  protocolFee?: ProtocolFeeTransfer;
}

export interface AccountInfo {
  address: Address;
  lamports: Lamports;
  owner: Address;
  data: Uint8Array;
  executable: boolean;
  space: bigint;
}

export interface TokenBalance {
  /** Index into the transaction's full account list (static, then loaded). */
  accountIndex: number;
  mint: Mint;
  owner: Address | null;
  programId: Address | null;
  amount: Raw;
  decimals: number;
}

/** Pre and post balances of one transaction or simulation, keyed by account index (H6). */
export interface BalanceSnapshot {
  /** Static keys, then loaded writable, then loaded readonly. */
  accountKeys: Address[];
  preLamports: Lamports[];
  postLamports: Lamports[];
  preTokens: TokenBalance[];
  postTokens: TokenBalance[];
  /** null when the source gave none: never assumed. */
  fee: Lamports | null;
}

export interface ParsedIx {
  programId: Address;
  accounts: Address[];
  /** jsonParsed form when the RPC decoded it. */
  parsed: { type: string; info: Readonly<Record<string, unknown>> } | null;
  /** base58 data when not parsed. */
  data: string | null;
  stackHeight: number | null;
}

export interface InstructionError {
  instructionIndex: number;
  /** Custom program error code, when it is one. */
  custom: number | null;
  /** The RPC's error, as text, for logs only. */
  raw: string;
}

export interface SimResult {
  err: InstructionError | { raw: string } | null;
  logs: string[];
  unitsConsumed: bigint | null;
  balances: BalanceSnapshot;
  /** Post-state of the requested addresses, in order; all null when the simulation failed. */
  accounts: (AccountInfo | null)[];
  inner: { index: number; instructions: ParsedIx[] }[];
}

export interface ParsedTx {
  signature: string;
  slot: bigint;
  blockTime: UnixMs | null;
  version: "legacy" | 0 | 1;
  failed: boolean;
  /** accountKeys[0]. */
  feePayer: Address;
  signers: Address[];
  balances: BalanceSnapshot;
  instructions: ParsedIx[];
  inner: { index: number; instructions: ParsedIx[] }[];
  logs: string[];
}

export interface SignatureInfo {
  signature: string;
  slot: bigint;
  blockTime: UnixMs | null;
  failed: boolean;
}

export interface SignatureStatus {
  slot: bigint;
  confirmations: number | null;
  failed: boolean;
  /** InstructionError when the transaction failed. */
  err: InstructionError | { raw: string } | null;
  confirmationStatus: "processed" | "confirmed" | "finalized" | null;
}

export interface Blockhash {
  blockhash: string;
  lastValidBlockHeight: bigint;
  contextSlot: bigint;
}

export interface Rpc {
  getLatestBlockhash(): Promise<Blockhash>;
  getBlockHeight(): Promise<bigint>;
  getMultipleAccounts(addresses: readonly Address[]): Promise<(AccountInfo | null)[]>;
  getRecentPrioritizationFees(
    addresses: readonly Address[],
  ): Promise<{ slot: bigint; microLamportsPerCu: bigint }[]>;
  /** Optional Helius `getPriorityFeeEstimate` per writable accounts; null when unsupported. */
  getPriorityFeeEstimate?(
    addresses: readonly Address[],
    level?: "Medium" | "High" | "VeryHigh",
  ): Promise<bigint | null>;
  getMinimumBalanceForRentExemption(size: number): Promise<Lamports>;
  /** sigVerify false, replaceRecentBlockhash false, processed, inner instructions on. */
  simulateTransaction(wire: Uint8Array, accounts: readonly Address[]): Promise<SimResult>;
  /** skipPreflight true, maxRetries 0. Returns the signature. */
  sendTransaction(wire: Uint8Array): Promise<string>;
  /** Optional Helius proxied Jito atomic bundle submission (1..5 signed txs); returns bundleId. */
  sendBundle?(wires: readonly Uint8Array[]): Promise<string>;
  getSignatureStatuses(signatures: readonly string[]): Promise<(SignatureStatus | null)[]>;
  getSignaturesForAddress(
    address: Address,
    options: { limit: number; before?: string },
  ): Promise<SignatureInfo[]>;
  /** jsonParsed, maxSupportedTransactionVersion 1, confirmed; batched by ≤ 10. */
  getTransactions(signatures: readonly string[]): Promise<(ParsedTx | null)[]>;
  /** Calls, 429s and errors so far, served at /internal/status. */
  counters(): Readonly<UpstreamCounters>;
}

export interface UpstreamCounters {
  calls: number;
  rateLimited: number;
  errors: number;
}
