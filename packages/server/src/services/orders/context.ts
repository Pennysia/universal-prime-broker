/**
 * What the submit re-check and the settler need from a build that the stored order does not
 * carry (it holds the message bytes, not the facts behind them): the derived accounts, the
 * composed instructions, the simulated writable set and its pre-state, the limits the policy
 * accepted, and the program of each top-level instruction. Server-only, in memory, bounded,
 * and kept for CONTEXT_TTL_MS: long past any ticket's 45 s and any order's last valid block
 * height. Without its context an order is never sent (submit fails closed); the settler then
 * classifies a failure without knowing which instruction was the guard (chain_error).
 */
import type { Lamports, Raw } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { OrderAccounts } from "@upb/solana/tx/compose";
import type { AccountInfo, Address, Ix } from "@upb/solana/types";

export const CONTEXT_TTL_MS = 10 * 60 * 1000;
export const MAX_CONTEXTS = 2_000;

export interface BuildContext {
  accounts: OrderAccounts;
  amount: Raw;
  /** The reviewed floor, signed into the output guard. */
  floor: Raw;
  /** The tip the value rules accepted, in lamports (0 when Sender is off). */
  tip: bigint;
  outputRent: Lamports;
  /** Our composed instructions, in message order. */
  instructions: readonly Ix[];
  /** Every writable key of the message, static then loaded: what the simulation returns. */
  writable: readonly Address[];
  preState: ReadonlyMap<Address, AccountInfo | null>;
  /** The compute-unit limit the policy accepted. */
  limit: number;
  /** The program of each top-level instruction, in order. */
  programs: readonly Address[];
}

export interface ContextBook {
  put(orderId: string, context: BuildContext): void;
  get(orderId: string): BuildContext | null;
  /** The program of instruction `index` of an order's message, or null when unknown. */
  programAt(orderId: string): (index: number) => Address | null;
}

export function createContextBook(options: {
  clock: Clock;
  ttlMs?: number;
  maxEntries?: number;
}): ContextBook {
  const { clock } = options;
  const ttlMs = options.ttlMs ?? CONTEXT_TTL_MS;
  const max = options.maxEntries ?? MAX_CONTEXTS;
  const entries = new Map<string, { at: number; context: BuildContext }>();

  const get = (orderId: string): BuildContext | null => {
    const entry = entries.get(orderId);
    if (entry === undefined) return null;
    if (clock.now() - entry.at >= ttlMs) {
      entries.delete(orderId);
      return null;
    }
    return entry.context;
  };

  return {
    put(orderId, context) {
      const now = clock.now();
      for (const [id, entry] of entries) {
        if (now - entry.at < ttlMs) break;
        entries.delete(id);
      }
      while (entries.size >= max) {
        const oldest = entries.keys().next();
        if (oldest.done === true) break;
        entries.delete(oldest.value);
      }
      entries.set(orderId, { at: now, context });
    },
    get,
    programAt(orderId) {
      const programs = get(orderId)?.programs ?? [];
      return (index) => programs[index] ?? null;
    },
  };
}
