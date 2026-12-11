import { BUILD_TICKET_EXAMPLE, ORDER_VIEW_EXAMPLE } from "@upb/core/contract/examples/order";
import { describe, expect, it } from "vitest";
import {
  ACTIVE_ORDER_KEY,
  activeOrderIdForEvent,
  clearActiveOrderIdIf,
  readActiveOrderId,
  type StorageLike,
  writeActiveOrderId,
} from "./active-order";
import { decodeOrder, decodeTicket } from "./testing";

const TICKET = decodeTicket(BUILD_TICKET_EXAMPLE);
const ORDER = decodeOrder(ORDER_VIEW_EXAMPLE);

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe("active-order storage", () => {
  it("persists valid order ids, ignores malformed ones, and clears only matching ids", () => {
    const storage = memoryStorage();
    expect(readActiveOrderId(storage)).toBeNull();

    writeActiveOrderId("../bad", storage);
    expect(readActiveOrderId(storage)).toBeNull();

    writeActiveOrderId(TICKET.orderId, storage);
    expect(readActiveOrderId(storage)).toBe(TICKET.orderId);

    clearActiveOrderIdIf("CONSTRUCTED-EXAMPLE-other-2", storage);
    expect(readActiveOrderId(storage)).toBe(TICKET.orderId);

    clearActiveOrderIdIf(TICKET.orderId, storage);
    expect(readActiveOrderId(storage)).toBeNull();
  });

  it("ignores malformed pre-existing values and tolerates throwing storage", () => {
    const bad = memoryStorage({ [ACTIVE_ORDER_KEY]: "not/valid" });
    expect(readActiveOrderId(bad)).toBeNull();

    const broken: StorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(readActiveOrderId(broken)).toBeNull();
    expect(() => writeActiveOrderId(TICKET.orderId, broken)).not.toThrow();
    expect(() => clearActiveOrderIdIf(TICKET.orderId, broken)).not.toThrow();
  });
});

describe("activeOrderIdForEvent", () => {
  it("persists while submitting, confirming, or failed with unknown outcome; clears when settled", () => {
    expect(activeOrderIdForEvent({ phase: "building" })).toBeUndefined();
    expect(activeOrderIdForEvent({ phase: "signing", ticket: TICKET })).toBeUndefined();
    expect(activeOrderIdForEvent({ phase: "submitting", ticket: TICKET })).toBe(TICKET.orderId);
    expect(activeOrderIdForEvent({ phase: "confirming", ticket: TICKET, order: ORDER })).toBe(
      TICKET.orderId,
    );
    expect(
      activeOrderIdForEvent({
        phase: "failed",
        failure: { step: "confirm", kind: "api", code: "unreachable" },
        sent: "unknown",
        ticket: TICKET,
        order: null,
      }),
    ).toBe(TICKET.orderId);
    expect(
      activeOrderIdForEvent({
        phase: "failed",
        failure: { step: "sign", kind: "wallet", code: "rejected" },
        sent: "no",
        ticket: TICKET,
        order: null,
      }),
    ).toBeNull();
    expect(
      activeOrderIdForEvent({
        phase: "failed",
        failure: { step: "confirm", kind: "order", reason: "min_not_met" },
        sent: "yes",
        ticket: TICKET,
        order: ORDER,
      }),
    ).toBeNull();
    expect(
      activeOrderIdForEvent({
        phase: "done",
        ticket: TICKET,
        order: { ...ORDER, state: "landed" },
      }),
    ).toBeNull();
  });
});
