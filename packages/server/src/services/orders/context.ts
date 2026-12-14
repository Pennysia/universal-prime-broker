/**
 * What the submit re-check and the settler need from a build that the stored order does not
 * carry (it holds the message bytes, not the facts behind them): the derived accounts, the
 * composed instructions, the simulated writable set (submit reads its pre-state again), the
 * limits the policy accepted, and the program of each top-level instruction. Server-only, in
 * memory, bounded, and kept for CONTEXT_TTL_MS: long past any ticket's 45 s and any order's
 * last valid block height. Without its context an order is never sent (submit fails closed); the settler then
 * classifies a failure without knowing which instruction was the guard (chain_error).
 */
import type { Lamports, Raw } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { OrderAccounts } from "@upb/solana/tx/compose";
import type { Address, EscrowSettlement, Ix } from "@upb/solana/types";
import type { OrderStore } from "../../apis";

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
  /** The compute-unit limit the policy accepted. */
  limit: number;
  /** The program of each top-level instruction, in order. */
  programs: readonly Address[];
  /** Present when the order is an async on-chain escrow intent swap. */
  settlement?: EscrowSettlement | null;
}

export interface ContextBook {
  put(orderId: string, context: BuildContext): void;
  get(orderId: string): BuildContext | null;
  /** The program of instruction `index` of an order's message, or null when unknown. */
  programAt(orderId: string): (index: number) => Address | null;
}

export interface ContextBookOptions {
  clock: Clock;
  ttlMs?: number;
  maxEntries?: number;
  /** When provided, protects active orders ahead of expired/failed/landed orders during eviction. */
  store?: Pick<OrderStore, "get">;
}

export function createContextBook(options: ContextBookOptions): ContextBook {
  const { clock, store } = options;
  const ttlMs = options.ttlMs ?? CONTEXT_TTL_MS;
  const max = options.maxEntries ?? MAX_CONTEXTS;
  const entries = new Map<string, { at: number; context: BuildContext }>();

  /**
   * Lower tier is evicted first when at capacity:
   * 0: missing from store, terminal (landed/failed/expired), or built past expiresAt
   * 1: active built order (unexpired ticket)
   * 2: in-flight order (submitting/submitted)
   */
  const evictionTier = (orderId: string, now: number): number => {
    if (store === undefined) return 0;
    const order = store.get(orderId);
    if (order === null) return 0;
    if (order.state === "submitting" || order.state === "submitted") return 2;
    if (order.state === "built") return now >= order.expiresAt ? 0 : 1;
    return 0;
  };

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
        if (now - entry.at >= ttlMs) entries.delete(id);
      }
      entries.delete(orderId);
      while (entries.size >= max) {
        let victim: string | null = null;
        let victimTier = Number.POSITIVE_INFINITY;
        for (const id of entries.keys()) {
          const tier = evictionTier(id, now);
          if (tier < victimTier) {
            victim = id;
            victimTier = tier;
            if (tier === 0) break;
          }
        }
        if (victim === null) break;
        entries.delete(victim);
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
