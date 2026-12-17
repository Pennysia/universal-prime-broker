/**
 * Bounded short-TTL ticket store & verification wrapper for Jupiter Trigger Spot Limit orders.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import {
  inspectTriggerTransaction,
  verifyAndSerializeTriggerTx,
} from "@upb/solana/tx/verify-trigger";
import type { Address } from "@upb/solana/types";

export const LIMIT_TICKET_TTL_MS = 120_000;
const MAX_LIMIT_TICKETS = 500;

export interface StoredLimitTicket {
  readonly ticketId: string;
  readonly kind: "create" | "cancel";
  readonly requestId: string;
  readonly orderKey: string | null;
  readonly wallet: Address;
  readonly sigCount: number;
  readonly extraSignatures: Uint8Array;
  readonly txMessage: Uint8Array;
  readonly expiresAt: UnixMs;
  used: boolean;
}

export interface LimitTicketStore {
  put(ticket: StoredLimitTicket): void;
  get(ticketId: string): StoredLimitTicket | null;
}

export function createLimitTicketStore(clock: Clock): LimitTicketStore {
  const map = new Map<string, StoredLimitTicket>();
  const sweep = () => {
    const now = clock.now();
    for (const [id, item] of map) {
      if (now >= item.expiresAt) map.delete(id);
    }
  };
  return {
    put(ticket) {
      sweep();
      while (map.size >= MAX_LIMIT_TICKETS) {
        const first = map.keys().next().value;
        if (first === undefined) break;
        map.delete(first);
      }
      map.set(ticket.ticketId, ticket);
    },
    get(ticketId) {
      sweep();
      return map.get(ticketId) ?? null;
    },
  };
}

export function inspectLimitWire(wire: Uint8Array, wallet: Address) {
  return inspectTriggerTransaction(wire, wallet);
}

export async function verifyAndSerializeLimitTx(
  ticket: StoredLimitTicket,
  signedTransactionB64: string,
): Promise<{ readonly ourWire: Uint8Array; readonly signature: string }> {
  const clientWire = new Uint8Array(Buffer.from(signedTransactionB64.trim(), "base64"));
  return verifyAndSerializeTriggerTx(ticket, clientWire);
}
