/**
 * Titan instruction parsing and SwapRouteV3 checks (titan/NOTES.md). Titan encodes each
 * instruction as `{ p: programId, a: [{ p, s, w }], d: base64 }`. Exactly one SwapRouteV3
 * instruction may appear; allowed compute-budget (limit/price only, never RequestHeapFrame)
 * and System/Token/Token-2022/ATA setup/cleanup instructions are discarded.
 */
import type { Address } from "@solana/kit";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "@upb/solana/constants";
import type { AccountRole, Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import {
  asAddress,
  asRecord,
  decodeBase64,
  onlyTakerSigns,
  readU16,
  readU64,
  startsWith,
} from "../instruction";
import {
  SWAP_ROUTE_V3,
  SWAP_ROUTE_V3_ACCOUNTS,
  SWAP_ROUTE_V3_DATA,
  SWAP_ROUTE_V3_SPL_FLAGS,
  TITAN_PROGRAM,
} from "./program";

const MAX_INSTRUCTIONS = 32;
/**
 * SwapRouteV3 consolidates multi-hop and split routes into one instruction that repeats shared
 * accounts across hops (mainnet txs regularly have 75-92 metas for ~50 unique tx keys). Bound
 * metas to 256 (matching Solana's v0 key-index space); compileV0 enforces the 1,232-byte limit.
 */
export const MAX_TITAN_IX_ACCOUNTS = 256;
const DISCARDABLE = new Set<Address>([
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  ATA_PROGRAM,
]);

const role = (s: boolean, w: boolean): AccountRole => (s ? (w ? "ws" : "rs") : w ? "w" : "r");

/** Pads unpadded standard base64 returned by Titan's quote API before strict decoding. */
function padTitanBase64(value: unknown): unknown {
  if (typeof value !== "string" || value.includes("=")) return value;
  const rem = value.length % 4;
  if (rem === 2) return `${value}==`;
  if (rem === 3) return `${value}=`;
  return value;
}

/** Parses Titan's short-name instruction `{ p, a: [{ p, s, w }], d }` into our `Ix`. */
export function parseTitanIx(value: unknown): Ix | null {
  const ix = asRecord(value);
  if (ix === null) return null;
  const programAddress = asAddress(ix["p"]);
  const data = decodeBase64(padTitanBase64(ix["d"]));
  const metas = ix["a"];
  if (programAddress === null || data === null || !Array.isArray(metas)) return null;
  if (metas.length > MAX_TITAN_IX_ACCOUNTS) return null;
  const accounts: Ix["accounts"] = [];
  for (const item of metas) {
    const meta = asRecord(item);
    const pubkey = asAddress(meta?.["p"]);
    const s = meta?.["s"];
    const w = meta?.["w"];
    if (pubkey === null || typeof s !== "boolean" || typeof w !== "boolean") return null;
    accounts.push({ address: pubkey, role: role(s, w) });
  }
  return { programAddress, accounts, data };
}

/** Allows only SetComputeUnitLimit (tag 2, 5 B) and SetComputeUnitPrice (tag 3, 9 B). */
const isDiscardableBudget = (ix: Ix) =>
  (ix.data[0] === 2 && ix.data.length === 5) || (ix.data[0] === 3 && ix.data.length === 9);

/** Extracts the single Titan swap instruction and refuses unexpected programs or co-signers. */
export function extractTitanSwap(
  value: unknown,
  accounts: TakerAccounts,
): { ok: true; swap: Ix } | { ok: false; reason: string } {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_INSTRUCTIONS) {
    return { ok: false, reason: "instructions" };
  }
  let swap: Ix | null = null;
  for (const item of value) {
    const ix = parseTitanIx(item);
    if (ix === null) return { ok: false, reason: "swap_instruction" };
    if (!onlyTakerSigns(ix, accounts.taker)) return { ok: false, reason: "swap_signer" };
    if (ix.programAddress === TITAN_PROGRAM) {
      if (swap !== null) return { ok: false, reason: "multiple_swaps" };
      swap = ix;
    } else if (ix.programAddress === COMPUTE_BUDGET_PROGRAM) {
      if (!isDiscardableBudget(ix)) return { ok: false, reason: "compute_budget" };
    } else if (!DISCARDABLE.has(ix.programAddress)) {
      return { ok: false, reason: "unexpected_program" };
    }
  }
  return swap === null ? { ok: false, reason: "missing_swap" } : { ok: true, swap };
}

/** Verifies SwapRouteV3 discriminator, signers, ATAs, zero fee slots/rate, amount, out/min and slippage. */
export function checkTitanSwap(
  swap: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
  providerMin: Raw,
): string | null {
  if (swap.programAddress !== TITAN_PROGRAM) return "swap_program";
  if (!startsWith(swap.data, SWAP_ROUTE_V3) || swap.data.length < SWAP_ROUTE_V3_DATA.minLength) {
    return "swap_instruction";
  }
  const flags = swap.data[SWAP_ROUTE_V3_DATA.flags];
  // 0x02 = SPL input -> SPL output; 0x03 = SPL input -> wSOL output (outputWsol=true).
  const allowWsolOut = request.buy === WSOL_MINT;
  if (
    flags !== SWAP_ROUTE_V3_SPL_FLAGS &&
    !(allowWsolOut && flags === (SWAP_ROUTE_V3_SPL_FLAGS | 0x01))
  ) {
    return "swap_flags";
  }
  if (swap.accounts.length < SWAP_ROUTE_V3_ACCOUNTS.minLength) return "swap_instruction";
  const at = (i: number) => swap.accounts[i];
  const payer = at(SWAP_ROUTE_V3_ACCOUNTS.payer);
  if (payer?.address !== accounts.taker || !payer.role.endsWith("s")) return "swap_payer";
  const user = at(SWAP_ROUTE_V3_ACCOUNTS.user);
  if (user?.address !== accounts.taker || !user.role.endsWith("s")) return "swap_signer";
  if (!onlyTakerSigns(swap, accounts.taker)) return "swap_signer";
  const src = at(SWAP_ROUTE_V3_ACCOUNTS.userSourceTokenAccount);
  if (src?.address !== accounts.source || src.role !== "w") return "swap_source";
  const dst = at(SWAP_ROUTE_V3_ACCOUNTS.userDestinationTokenAccount);
  if (dst?.address !== accounts.destination || dst.role !== "w") return "swap_destination";
  if (
    at(SWAP_ROUTE_V3_ACCOUNTS.tokenProgram)?.address !== TOKEN_PROGRAM ||
    at(SWAP_ROUTE_V3_ACCOUNTS.token2022Program)?.address !== TOKEN_2022_PROGRAM ||
    at(SWAP_ROUTE_V3_ACCOUNTS.systemProgram)?.address !== SYSTEM_PROGRAM ||
    at(SWAP_ROUTE_V3_ACCOUNTS.associatedTokenProgram)?.address !== ATA_PROGRAM ||
    at(SWAP_ROUTE_V3_ACCOUNTS.sentinel)?.address !== TITAN_PROGRAM
  ) {
    return "swap_programs";
  }
  if (at(SWAP_ROUTE_V3_ACCOUNTS.feeAccount)?.address !== TITAN_PROGRAM) return "swap_fee_account";
  if (at(SWAP_ROUTE_V3_ACCOUNTS.positiveSlippageFeeReceiver)?.address !== TITAN_PROGRAM) {
    return "swap_positive_slippage_fee";
  }
  if (readU64(swap.data, SWAP_ROUTE_V3_DATA.inAmount) !== request.amount) return "swap_amount";
  const swapOut = readU64(swap.data, SWAP_ROUTE_V3_DATA.outOrMin);
  if (swapOut === null || swapOut < providerMin) return "swap_out";
  if (readU16(swap.data, SWAP_ROUTE_V3_DATA.slippageBps) !== request.slippageBps) {
    return "swap_slippage";
  }
  if (readU16(swap.data, SWAP_ROUTE_V3_DATA.clientFeeRate) !== 0) return "swap_fee_rate";
  return null;
}
