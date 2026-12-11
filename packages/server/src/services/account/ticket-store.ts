/**
 * In-memory withdraw ticket store with short TTL and atomic single-use replay prevention.
 */
import type { Lamports, Mint, Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { ExpectedTransfer } from "@upb/solana/tx/transfer/types";

export const WITHDRAW_TICKET_TTL_MS = 45_000;
export const MAX_WITHDRAW_TICKETS = 10_000;

export type WithdrawTicketState = "built" | "submitting" | "submitted" | "failed";

export interface WithdrawSummary {
  readonly wallet: Wallet;
  readonly recipient: Wallet;
  readonly mint: Mint;
  readonly amount: Raw;
  readonly decimals: number;
  readonly isNativeSol: boolean;
  readonly createRecipientAta: boolean;
  readonly estimatedFeeLamports: Lamports;
  readonly recipientRentLamports: Lamports;
}

export interface StoredWithdrawTicket {
  readonly ticketId: string;
  readonly state: WithdrawTicketState;
  readonly wallet: Wallet;
  readonly recipient: Wallet;
  readonly mint: Mint;
  readonly amount: Raw;
  readonly message: Uint8Array;
  readonly unsignedWire: Uint8Array;
  readonly expected: ExpectedTransfer;
  readonly summary: WithdrawSummary;
  readonly lastValidBlockHeight: bigint;
  readonly createdAt: UnixMs;
  readonly expiresAt: UnixMs;
  readonly signature: string | null;
  readonly signedWire: Uint8Array | null;
}

export type WithdrawClaimResult =
  | { ok: true; ticket: StoredWithdrawTicket }
  | { ok: false; reason: "not_found" | "expired" | "already_used" };

export interface WithdrawTicketStore {
  put(ticket: StoredWithdrawTicket, now: UnixMs): void;
  get(ticketId: string): StoredWithdrawTicket | null;
  /** Atomic single-use compare-and-set: built -> submitting only while expiresAt > now. */
  claim(
    ticketId: string,
    now: UnixMs,
    signature: string,
    signedWire: Uint8Array,
  ): WithdrawClaimResult;
  mark(ticketId: string, state: "submitted" | "failed"): void;
  size(): number;
}

export function createWithdrawTicketStore(maxSize = MAX_WITHDRAW_TICKETS): WithdrawTicketStore {
  const map = new Map<string, StoredWithdrawTicket>();

  function pruneExpired(now: UnixMs): void {
    for (const [id, t] of map) {
      if (t.state === "built" && now >= t.expiresAt) map.delete(id);
    }
    while (map.size >= maxSize) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  return {
    put(ticket, now) {
      if (map.size >= maxSize) pruneExpired(now);
      map.set(ticket.ticketId, ticket);
    },
    get(ticketId) {
      return map.get(ticketId) ?? null;
    },
    claim(ticketId, now, signature, signedWire) {
      const current = map.get(ticketId);
      if (current === undefined) return { ok: false, reason: "not_found" };
      if (current.state !== "built") return { ok: false, reason: "already_used" };
      if (now >= current.expiresAt) return { ok: false, reason: "expired" };
      const updated: StoredWithdrawTicket = {
        ...current,
        state: "submitting",
        signature,
        signedWire,
      };
      map.set(ticketId, updated);
      return { ok: true, ticket: updated };
    },
    mark(ticketId, state) {
      const current = map.get(ticketId);
      if (current !== undefined) map.set(ticketId, { ...current, state });
    },
    size() {
      return map.size;
    },
  };
}
