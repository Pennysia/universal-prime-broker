/**
 * The build's chain work (design 3.5): one batched read, compose, compile, the policy check
 * and ONE simulation on the final bytes.
 *
 *   draft compose (accounts only) → writable accounts
 *   → in parallel: getLatestBlockhash (confirmed) · getMultipleAccounts(tables + writable
 *     pre-state) · getRecentPrioritizationFees(the swap's writable accounts) · output rent
 *   → compose with the measured compute budget → compileV0 (policy keys kept static)
 *   → checkPolicy → simulateTransaction(unsigned bytes) → normaliseSim
 *
 * Lookup tables are read and decoded by us, never taken from the provider; a table that is
 * missing or malformed refuses the offer. The writable set does not depend on the budget, so
 * the draft's pre-state covers the final message (checked). Every refusal is the security
 * core's own ApiError and is passed on unchanged; the effects check happens in ticket.ts.
 */
import { TOKEN_ACCOUNT_SIZE } from "@upb/core/fees";
import type { Lamports, Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import {
  SENDER_MAX_MIN_TIP_LAMPORTS,
  SENDER_MIN_TIP_LAMPORTS,
  SENDER_TIP_ACCOUNTS,
  TOKEN_2022_PROGRAM,
} from "@upb/solana/constants";
import { decodeLookupTable } from "@upb/solana/rpc/alt";
import { compileV0, type ResolvedTable, staticPolicyKeys } from "@upb/solana/tx/compile";
import { type Composed, compose, type Leg, type Tip } from "@upb/solana/tx/compose";
import { type ComputeBudget, computeBudget } from "@upb/solana/tx/compute";
import { checkPolicy, type TxInfo, writableAccounts } from "@upb/solana/tx/policy/check";
import { unsignedTransaction } from "@upb/solana/tx/serialize";
import { type NormalisedSim, normaliseSim } from "@upb/solana/tx/sim";
import type {
  AccountInfo,
  Address,
  Blockhash,
  EscrowSettlement,
  Rpc,
  SwapParts,
  SwapProgramRule,
} from "@upb/solana/types";
import type { PrioritySample } from "../../../apis";
import type { RandomFn } from "../../../module";
import type { BlockhashReader } from "./rpc-cache";

/** getRecentPrioritizationFees takes at most this many accounts. */
const MAX_FEE_ACCOUNTS = 128;

export interface PipelineDeps {
  rpc: Pick<
    Rpc,
    | "getLatestBlockhash"
    | "getMultipleAccounts"
    | "getRecentPrioritizationFees"
    | "getPriorityFeeEstimate"
    | "simulateTransaction"
  >;
  clock: Clock;
  random: RandomFn;
  /** True when sending through Sender: the transaction then carries a tip. */
  senderOn: boolean;
  /** Rent-exempt minimum for an account of `size` bytes, read from the chain. */
  rent(size: number): Promise<Lamports>;
  /** Optional short-TTL cached blockhash reader to deduplicate burst RPC calls. */
  latestBlockhash?: BlockhashReader;
  /** Told the compute-unit price each build measured (quotes estimate from it). */
  onSample?(sample: PrioritySample): void;
}

export interface PipelineInput {
  taker: Wallet;
  sell: Leg;
  buy: Leg;
  /** Optional exact ATA byte size (for Token-2022 mints with required account extensions). */
  buyAccountSize?: number;
  amount: Raw;
  /** The reviewed floor the user saw. */
  floor: Raw;
  parts: SwapParts;
  /** The swap programs of the provider that built the parts. */
  rules: readonly SwapProgramRule[];
  /** Optional execution lane: "standard" (SWQOS) or "mev_protect" (Sender Max multi-path). */
  executionMode?: "standard" | "mev_protect";
}

export interface Prepared {
  /** The exact message bytes the wallet signs. */
  message: Uint8Array;
  composed: Composed;
  budget: ComputeBudget;
  tip: Tip | null;
  info: TxInfo;
  sim: NormalisedSim;
  blockhash: Blockhash;
  /** Stamped before the blockhash was fetched: the ticket expires 45 s after. */
  blockhashAt: UnixMs;
  preState: ReadonlyMap<Address, AccountInfo | null>;
  /** Rent-exempt minimum of the output token account. */
  outputRent: Lamports;
  /** Provider's quoted gross output (used as expectedOut for async escrow orders). */
  quotedOut: Raw;
  /** Present when the provider built an async on-chain escrow intent swap. */
  settlement: EscrowSettlement | null;
}

/** A published Sender tip account, chosen at random (kept static in the message). */
export function pickTip(
  random: RandomFn,
  executionMode: "standard" | "mev_protect" = "standard",
): Tip {
  const byte = random(1)[0] ?? 0;
  const account = SENDER_TIP_ACCOUNTS[byte % SENDER_TIP_ACCOUNTS.length];
  if (account === undefined) throw new RangeError("no Sender tip accounts");
  const lamports =
    executionMode === "mev_protect" ? SENDER_MAX_MIN_TIP_LAMPORTS : SENDER_MIN_TIP_LAMPORTS;
  return { account, lamports };
}

function swapWritable(parts: SwapParts): Address[] {
  const out = new Set<Address>();
  for (const a of parts.swap.accounts) if (a.role.startsWith("w")) out.add(a.address);
  return [...out].slice(0, MAX_FEE_ACCOUNTS);
}

function resolveTables(addresses: readonly Address[], accounts: readonly (AccountInfo | null)[]) {
  return addresses.map((address, i): ResolvedTable => {
    const table = decodeLookupTable(accounts[i] ?? null);
    if (table === null || table.address !== address) {
      throw new ApiError("offer_unavailable", "The offer is no longer available", {
        reason: "lookup_table",
      });
    }
    return { address, addresses: table.addresses, deactivated: table.deactivated };
  });
}

export async function prepare(deps: PipelineDeps, input: PipelineInput): Promise<Prepared> {
  const { rpc, clock } = deps;
  const { parts, amount, floor, sell, buy } = input;
  const wallet = input.taker as string as Address;
  const executionMode = input.executionMode ?? "standard";
  const tip = deps.senderOn ? pickTip(deps.random, executionMode) : null;
  const base = { wallet, sell, buy, amount, floor, parts, tip };

  // The accounts do not depend on the budget: a draft gives the writable set to read.
  const draft = await compose({ ...base, budget: computeBudget(parts.cuHint, []) });
  const writable = writableAccounts(draft.instructions);
  const tables = parts.lookupTables;
  const size =
    input.buyAccountSize ??
    TOKEN_ACCOUNT_SIZE[buy.program === TOKEN_2022_PROGRAM ? "token-2022" : "spl-token"];

  const swapKeys = swapWritable(parts);
  const fallbackBlockhashAt = clock.now();
  const [bhEntry, accounts, fees, heliusFee, outputRent] = await Promise.all([
    deps.latestBlockhash !== undefined
      ? deps.latestBlockhash()
      : rpc
          .getLatestBlockhash()
          .then((blockhash) => ({ blockhash, fetchedAt: fallbackBlockhashAt })),
    rpc.getMultipleAccounts([...tables, ...writable]),
    rpc.getRecentPrioritizationFees(swapKeys),
    rpc.getPriorityFeeEstimate !== undefined
      ? rpc
          .getPriorityFeeEstimate(swapKeys, executionMode === "mev_protect" ? "High" : "Medium")
          .catch(() => null)
      : Promise.resolve(null),
    deps.rent(size),
  ]);
  const blockhash = bhEntry.blockhash;
  const blockhashAt = bhEntry.fetchedAt;
  const resolved = resolveTables(tables, accounts);
  const preState = new Map<Address, AccountInfo | null>();
  writable.forEach((address, i) => {
    preState.set(address, accounts[tables.length + i] ?? null);
  });

  const feeSamples = heliusFee !== null ? [heliusFee] : fees.map((f) => f.microLamportsPerCu);
  const budget = computeBudget(parts.cuHint, feeSamples);
  deps.onSample?.({ microLamportsPerCu: budget.price, at: clock.now() });
  const composed = await compose({ ...base, budget });
  for (const address of writableAccounts(composed.instructions)) {
    if (!preState.has(address)) throw new RangeError("build: the budget changed the accounts");
  }
  const { message } = compileV0({
    payer: wallet,
    instructions: composed.instructions,
    blockhash: blockhash.blockhash,
    tables: resolved,
    keepStatic: staticPolicyKeys(composed.instructions, parts.swap),
  });
  const settlement = parts.settlement ?? null;
  const info = checkPolicy({
    message,
    tables: resolved,
    rules: input.rules,
    preState,
    accounts: composed.accounts,
    amount,
    floor,
    tip: !deps.senderOn ? "off" : executionMode === "mev_protect" ? "mev_protect" : "required",
    settlement,
    protocolFee: parts.protocolFee ?? null,
  });
  const simulated = await rpc.simulateTransaction(unsignedTransaction(message), info.writable);
  const sim = normaliseSim(simulated, info.writable, preState, info.values.limit, wallet);
  return {
    message,
    composed,
    budget,
    tip,
    info,
    sim,
    blockhash,
    blockhashAt,
    preState,
    outputRent,
    quotedOut: parts.quotedOut,
    settlement,
  };
}
