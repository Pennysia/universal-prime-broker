/**
 * Strict forward Borsh decoder and validator for DFlow Aggregator v4 `swap` (`SwapParams`) and
 * `swap2` (`Swap2Params`) instruction data, verified 2026-12-11 against on-chain Anchor IDL
 * `Cp2dCjxCWdktak2JiSrh87X6sz31EnDVKoTGtsHJvhYq` of `DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH`.
 *
 * Walks `actions: Vec<Action>` forward from byte 12, allowlists only spot swap actions and vetted
 * non-value-transfer metadata/guard actions, reads tail args at the exact post-`actions` offset,
 * and requires exact end-of-buffer consumption (`offset === data.length`).
 */
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { readU16, readU64, startsWith } from "../instruction";
import { DFLOW_SWAP, DFLOW_SWAP2, SWAP_DATA, SWAP2_DATA } from "./program";

const MAX_ACTIONS = 32;
const MAX_DYNAMIC_CANDIDATES = 64;
const MAX_LEG_CONSTRAINTS = 32;
const DYNAMIC_CANDIDATE_COUNT = 20;

/** Spot swap `Action` variants with 9-byte payload (`amount: u64`, `orchestrator_flags: u8`). */
const FIXED_SWAP_9 = new Set<number>([
  2, 3, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 26, 27, 28, 29, 30, 32, 33, 34, 39, 40,
  46, 47, 53, 54, 55, 56, 58, 59, 62, 65, 66, 67, 68, 70, 71, 74, 80, 81, 82, 83, 87,
]);

/** Other fixed-size spot swap `Action` variants (`amount: u64` at payload offset 0) → payload size. */
const FIXED_SWAP_OTHER: Readonly<Record<number, number>> = Object.freeze({
  0: 10, // WhirlpoolsSwap
  1: 10, // ClearpoolsSwap
  4: 10, // MeteoraDlmmSwap
  5: 10, // RaydiumClmmSwap
  6: 10, // RaydiumClmmSwapV2
  7: 10, // PhoenixSwap
  10: 10, // GammaSwap
  22: 10, // MeteoraDbcSwap
  23: 17, // HumidiFiSwap
  24: 10, // WhirlpoolsSwapV2
  25: 10, // MeteoraDlmmSwapV2
  41: 19, // SanctumInfinitySwap
  42: 14, // SanctumInfinityLiquidity
  44: 25, // ScorchSwap
  69: 10, // ByrealClmmSwapV3Dyn
  72: 13, // SanctumStakedexPrefund
  73: 13, // SanctumStakedexReserve
  75: 82, // GatorSwapSwap
  76: 10, // JupLendAmmSwap
  79: 11, // MeteoraDbcSwapWithHook
  85: 12, // MeteoraDlmmProSwap
  86: 10, // ArcherSwap
  88: 11, // OcelotSwap
});

/** Fixed-size vetted non-value-transfer metadata/guard actions → payload size. */
const META_FIXED: Readonly<Record<number, number>> = Object.freeze({ 37: 76, 38: 4, 61: 2 });

/** Spot swap variants with a `bool` or 2-variant `Side` enum at payload offset 8 (must be 0|1). */
const SWAP_BOOL_AT_8 = new Set<number>([0, 1, 7, 10, 22, 24, 79]);

/** Banned non-spot / fee / sponsor / wrap-unwrap / prediction `Action` variants. */
export const DFLOW_FORBIDDEN_ACTIONS: ReadonlySet<number> = new Set<number>([
  35, 36, 43, 45, 50, 51, 52, 57, 60, 63, 64, 77, 78, 84,
]);

/** Fixed payload lengths of non-unit `DynamicRouteV1CandidateAction` variants (tags 0..19). */
const DYN_CANDIDATE_FIXED: Readonly<Record<number, number>> = Object.freeze({
  3: 8,
  10: 1,
  12: 1,
  17: 1,
  19: 1,
});
const DYN_CANDIDATE_BOOL = new Set<number>([10, 12]);

export interface DecodedDflowSwap {
  kind: "swap" | "swap2";
  actionCount: number;
  /** Input amounts carried by each spot swap action (`null` = DynamicRouteV2 `None` candidate). */
  swapAmounts: readonly (readonly (bigint | null)[])[];
  quotedOutAmount: bigint;
  slippageBps: number;
  platformFeeBps: number;
  positiveSlippageFeeLimitPct: number;
}

export type DecodeDflowSwapResult =
  | { ok: true; decoded: DecodedDflowSwap }
  | { ok: false; reason: string };

function readU32(data: Uint8Array, at: number): number | null {
  if (at < 0 || at + 4 > data.length) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

const isBoolByte = (v: number | undefined): boolean => v === 0 || v === 1;

function skipDynamicCandidate(data: Uint8Array, start: number): number | null {
  if (start >= data.length) return null;
  const tag = data[start];
  if (tag === undefined || tag >= DYNAMIC_CANDIDATE_COUNT) return null;
  const payload = start + 1;
  const size = DYN_CANDIDATE_FIXED[tag] ?? 0;
  if (size > data.length - payload) return null;
  if (DYN_CANDIDATE_BOOL.has(tag) && !isBoolByte(data[payload])) return null;
  return payload + size;
}

function skipDynamicRouteV1(
  data: Uint8Array,
  start: number,
): { next: number; amounts: bigint[] } | null {
  let o = start;
  const count = readU32(data, o);
  o += 4;
  if (count === null || count < 1 || count > MAX_DYNAMIC_CANDIDATES) return null;
  for (let i = 0; i < count; i++) {
    const next = skipDynamicCandidate(data, o);
    if (next === null) return null;
    o = next;
  }
  const amount = readU64(data, o);
  if (amount === null || o + 9 > data.length) return null;
  return { next: o + 9, amounts: [amount] };
}

function skipDynamicRouteV2(
  data: Uint8Array,
  start: number,
): { next: number; amounts: (bigint | null)[] } | null {
  let o = start;
  const count = readU32(data, o);
  o += 4;
  if (count === null || count < 1 || count > MAX_DYNAMIC_CANDIDATES) return null;
  const amounts: (bigint | null)[] = [];
  for (let i = 0; i < count; i++) {
    const next = skipDynamicCandidate(data, o);
    if (next === null || next >= data.length) return null;
    o = next;
    const optTag = data[o++];
    if (optTag === 1) {
      const amount = readU64(data, o);
      if (amount === null) return null;
      amounts.push(amount);
      o += 8;
    } else if (optTag === 0) {
      amounts.push(null);
    } else {
      return null;
    }
  }
  return o + 1 <= data.length ? { next: o + 1, amounts } : null;
}

function skipAction(
  data: Uint8Array,
  start: number,
):
  | { ok: true; next: number; swapAmounts: (bigint | null)[] | null }
  | { ok: false; reason: string } {
  const tag = data[start];
  if (tag === undefined) return { ok: false, reason: "swap_data" };
  if (DFLOW_FORBIDDEN_ACTIONS.has(tag)) return { ok: false, reason: "swap_action_forbidden" };
  const payload = start + 1;

  if (FIXED_SWAP_9.has(tag) || tag in FIXED_SWAP_OTHER) {
    const size = FIXED_SWAP_OTHER[tag] ?? 9;
    if (size > data.length - payload) return { ok: false, reason: "swap_data" };
    if (SWAP_BOOL_AT_8.has(tag) && !isBoolByte(data[payload + 8])) {
      return { ok: false, reason: "swap_data" };
    }
    const amount = readU64(data, payload);
    return amount === null
      ? { ok: false, reason: "swap_data" }
      : { ok: true, next: payload + size, swapAmounts: [amount] };
  }
  if (tag === 31 || tag === 89) {
    const res = tag === 31 ? skipDynamicRouteV1(data, payload) : skipDynamicRouteV2(data, payload);
    return res === null
      ? { ok: false, reason: "swap_data" }
      : { ok: true, next: res.next, swapAmounts: res.amounts };
  }
  if (tag in META_FIXED) {
    const end = payload + (META_FIXED[tag] ?? 0);
    return end <= data.length
      ? { ok: true, next: end, swapAmounts: null }
      : { ok: false, reason: "swap_data" };
  }
  if (tag === 48 || tag === 49) {
    const len = readU32(data, payload);
    if (len === null || len > MAX_LEG_CONSTRAINTS) return { ok: false, reason: "swap_data" };
    const end = payload + 4 + len * (tag === 48 ? 8 : 9);
    return end <= data.length
      ? { ok: true, next: end, swapAmounts: null }
      : { ok: false, reason: "swap_data" };
  }
  return { ok: false, reason: "swap_action_unknown" };
}

/** Forward-decodes `SwapParams` or `Swap2Params`, consuming every byte of `data`. */
export function decodeDflowSwapData(data: Uint8Array): DecodeDflowSwapResult {
  const isV2 = startsWith(data, DFLOW_SWAP2);
  if (!isV2 && !startsWith(data, DFLOW_SWAP)) return { ok: false, reason: "swap_instruction" };
  const spec = isV2 ? SWAP2_DATA : SWAP_DATA;
  if (data.length < spec.minLength) return { ok: false, reason: "swap_data" };
  const actionCount = readU32(data, spec.actionsLenOffset);
  if (actionCount === null || actionCount < 1 || actionCount > MAX_ACTIONS) {
    return { ok: false, reason: "swap_actions" };
  }

  let cursor: number = spec.actionsOffset;
  const swapAmounts: (bigint | null)[][] = [];
  for (let i = 0; i < actionCount; i++) {
    const step = skipAction(data, cursor);
    if (!step.ok) return step;
    cursor = step.next;
    if (step.swapAmounts !== null) swapAmounts.push(step.swapAmounts);
  }
  if (swapAmounts.length < 1) return { ok: false, reason: "swap_actions" };
  if (cursor + spec.tailLength !== data.length) return { ok: false, reason: "swap_data" };

  const quotedOutAmount = readU64(data, cursor);
  const slippageBps = readU16(data, cursor + 8);
  const platformFeeBps = readU16(data, cursor + 10);
  const positiveSlippageFeeLimitPct = isV2 ? (data[cursor + 12] ?? 255) : 0;
  if (quotedOutAmount === null || slippageBps === null || platformFeeBps === null) {
    return { ok: false, reason: "swap_data" };
  }
  return {
    ok: true,
    decoded: {
      kind: isV2 ? "swap2" : "swap",
      actionCount,
      swapAmounts,
      quotedOutAmount,
      slippageBps,
      platformFeeBps,
      positiveSlippageFeeLimitPct,
    },
  };
}

function isPositiveBound(a: bigint | null, max: bigint): a is bigint {
  return a !== null && a > 0n && a <= max;
}

function checkSwapAmounts(
  swapAmounts: readonly (readonly (bigint | null)[])[],
  request: QuoteRequest,
  route?: readonly RouteHop[],
): boolean {
  const first = swapAmounts[0];
  if (first === undefined || first.length === 0) return false;
  if (swapAmounts.length === 1) return first.every((a) => a === request.amount);
  if (!first.every((a) => isPositiveBound(a, request.amount))) return false;
  if (route === undefined || route.length === 0) return true;
  if (route.filter((h) => h.inMint === request.sell).length === 1) {
    if (!first.every((a) => a === request.amount)) return false;
  }
  if (route.every((h) => h.inMint === request.sell && h.outMint === request.buy)) {
    let total = 0n;
    for (const amts of swapAmounts) {
      if (amts.length === 0 || !amts.every((a) => isPositiveBound(a, request.amount))) return false;
      const head = amts[0];
      if (head === undefined || head === null || amts.some((a) => a !== head)) return false;
      total += head;
    }
    const diff = total - request.amount;
    const tol = BigInt(swapAmounts.length);
    if (diff < -tol || diff > tol) return false;
  }
  return true;
}

/** Decodes and validates `swap`/`swap2` instruction data against `request`, `out`, and `route`. */
export function checkDflowSwapData(
  data: Uint8Array,
  request: QuoteRequest,
  out: Raw,
  route?: readonly RouteHop[],
): string | null {
  const res = decodeDflowSwapData(data);
  if (!res.ok) return res.reason;
  const { decoded } = res;
  if (!checkSwapAmounts(decoded.swapAmounts, request, route)) return "swap_amount";
  if (decoded.quotedOutAmount !== out) return "swap_out";
  if (decoded.slippageBps !== request.slippageBps) return "swap_slippage";
  if (decoded.platformFeeBps !== 0) return "platform_fee";
  if (decoded.kind === "swap2" && decoded.positiveSlippageFeeLimitPct !== 0) {
    return "positive_slippage_fee";
  }
  return null;
}
