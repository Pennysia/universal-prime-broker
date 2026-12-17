/**
 * Recent prioritization fees for the accounts a transaction writes, and their p50 (the
 * composer's unit price before its own floor and cap). No samples is null, never 0.
 */
import type { Address } from "@solana/kit";
import { type MicroLamportsPerCu, microLamportsPerCu } from "@upb/core/model/amount";
import type { RpcCaller } from "./batch";
import { arr, obj, uint } from "./fields";

/** The RPC's limit on accounts per getRecentPrioritizationFees call. */
export const MAX_FEE_ACCOUNTS = 128;

export interface FeeSample {
  slot: bigint;
  microLamportsPerCu: MicroLamportsPerCu;
}

export async function getRecentPrioritizationFees(
  caller: RpcCaller,
  accounts: readonly Address[],
): Promise<FeeSample[]> {
  const method = "getRecentPrioritizationFees";
  if (accounts.length > MAX_FEE_ACCOUNTS)
    throw new RangeError(`at most ${MAX_FEE_ACCOUNTS} accounts`);
  const rows = arr(await caller.call(method, [[...accounts]]), method, "result");
  return rows.map((row) => {
    const r = obj(row, method, "row");
    const fee = uint(r["prioritizationFee"], method, "prioritizationFee");
    return { slot: uint(r["slot"], method, "slot"), microLamportsPerCu: microLamportsPerCu(fee) };
  });
}

/** The nearest-rank median (zeros included: they are real slots); null without samples. */
export function p50(samples: readonly FeeSample[]): MicroLamportsPerCu | null {
  if (samples.length === 0) return null;
  const sorted = samples
    .map((s) => s.microLamportsPerCu)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.ceil(sorted.length / 2) - 1] ?? null;
}

export type PriorityFeeLevel = "Medium" | "High" | "VeryHigh";

/**
 * Helius `getPriorityFeeEstimate` for a transaction's exact writable account keys.
 * Returns null cleanly on non-Helius RPCs or malformed responses (caller falls back to
 * `getRecentPrioritizationFees`, never synthesizing a fee).
 */
export async function getPriorityFeeEstimate(
  caller: RpcCaller,
  accounts: readonly Address[],
  priorityLevel: PriorityFeeLevel = "Medium",
): Promise<MicroLamportsPerCu | null> {
  if (accounts.length === 0) return null;
  const keys = accounts.slice(0, MAX_FEE_ACCOUNTS);
  try {
    const result = await caller.call("getPriorityFeeEstimate", [
      { accountKeys: [...keys], options: { priorityLevel } },
    ]);
    if (result === null || typeof result !== "object" || Array.isArray(result)) return null;
    const raw = (result as Record<string, unknown>)["priorityFeeEstimate"];
    if (typeof raw === "bigint" && raw >= 0n) return microLamportsPerCu(raw);
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
      return microLamportsPerCu(BigInt(Math.ceil(raw)));
    }
    return null;
  } catch {
    return null;
  }
}
