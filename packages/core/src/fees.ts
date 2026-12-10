/**
 * Fee math and the one netOut. Every fee is a FeeLine in the mint it is paid in; only lines the
 * wallet pays and cannot get back count against what the user receives.
 */
import { ceilDiv } from "./bps";
import type { Lamports, MicroLamportsPerCu } from "./model/amount";

/** A compute-unit price is in micro-lamports (10^-6 lamport) per unit. */
export const MICRO_LAMPORTS_PER_LAMPORT = 1_000_000n;
/** The runtime's maximum compute-unit limit per transaction. */
export const MAX_COMPUTE_UNIT_LIMIT = 1_400_000;
/** Our cap on the priority fee of one transaction: 0.001 SOL. */
export const MAX_PRIORITY_LAMPORTS = 1_000_000n as Lamports;

/**
 * The priority fee the runtime charges: ⌈limit × price / 10^6⌉ lamports. The limit (not the
 * units consumed) is what is paid for.
 */
export function priorityLamports(limit: number, price: MicroLamportsPerCu): Lamports {
  if (!Number.isInteger(limit) || limit < 0 || limit > MAX_COMPUTE_UNIT_LIMIT) {
    throw new RangeError(`compute-unit limit ${limit} outside 0..${MAX_COMPUTE_UNIT_LIMIT}`);
  }
  if (price < 0n) throw new RangeError("compute-unit price must be ≥ 0");
  return ceilDiv(BigInt(limit) * price, MICRO_LAMPORTS_PER_LAMPORT) as Lamports;
}

/** True when a priority fee is within MAX_PRIORITY_LAMPORTS. */
export function withinPriorityCap(fee: Lamports): boolean {
  return fee >= 0n && fee <= MAX_PRIORITY_LAMPORTS;
}
