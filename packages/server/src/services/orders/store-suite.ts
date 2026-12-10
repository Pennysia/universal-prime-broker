/**
 * The OrderStore conformance suite (design 2.4): every implementation (memory now, SQL later)
 * runs it from its own test file. Imported only from *.test.ts; the caller passes the clock,
 * since non-test files may not import @upb/testkit.
 */
import { mint, raw, type UnixMs, unixMs, wallet } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import type { OrderState } from "@upb/core/model/order";
import { describe, expect, it } from "vitest";
import type { OrderStore, StoredOrder } from "../../apis";
import { ORDER_TTL_MS } from "./store";

export interface SuiteClock {
  now(): UnixMs;
  advance(ms: number): UnixMs;
}

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
/** A ticket is signable for this long in these fixtures. */
export const SUITE_TICKET_MS = 45_000;

export function suiteOffer(at: UnixMs): Offer {
  return {
    id: "jupiter:route-1",
    provider: "jupiter",
    sell: { mint: SOL, raw: raw(1_000_000_000n) },
    out: { mint: USDC, raw: raw(150_000_000n) },
    floor: { raw: raw(149_250_000n), enforcedBy: "lighthouse" },
    fees: [],
    net: { gross: raw(150_000_000n), fees: null, net: null, conversion: [] },
    vsMarket: { costCentiBps: null, reason: "no_reference", gateKnown: false },
    route: { hops: [] },
    providerImpactPct: null,
    quotedAt: at,
    expiresAt: unixMs(at + 10_000),
  };
}

export function storedOrder(id: string, at: UnixMs, state: OrderState = "built"): StoredOrder {
  const offer = suiteOffer(at);
  return {
    id,
    state,
    taker: TAKER,
    offer,
    terms: {
      sell: offer.sell,
      minOut: { mint: USDC, raw: offer.floor.raw },
      expectedOut: offer.out,
      fees: [],
    },
    checks: [],
    message: Uint8Array.of(0x80, 1, 0, 1, 2, 3),
    lastValidBlockHeight: 1_000n,
    createdAt: at,
    expiresAt: unixMs(at + SUITE_TICKET_MS),
    signature: null,
    signedWire: null,
    submittedAt: null,
    settledAt: null,
    failure: null,
    stages: {
      quoteMarket: null,
      quoted: offer.out.raw,
      builtMin: offer.floor.raw,
      simulated: null,
    },
    receipt: null,
  };
}

const ID = (n: number) => `o_order-${String(n).padStart(10, "0")}`;
const SIG = (n: number) => `sig-${n}`;
const WIRE = (n: number) => Uint8Array.of(1, n, n, n);

/** Runs the shared behaviour every OrderStore must have. */
export function orderStoreSuite(
  name: string,
  make: (clock: SuiteClock, limits: { maxEntries: number }) => OrderStore,
  newClock: () => SuiteClock,
): void {
  describe(`OrderStore conformance: ${name}`, () => {
    const setup = (maxEntries = 100) => {
      const clock = newClock();
      return { clock, store: make(clock, { maxEntries }) };
    };

    it("puts, gets and misses", () => {
      const { clock, store } = setup();
      const order = storedOrder(ID(1), clock.now());
      store.put(order);
      expect(store.get(ID(1))).toEqual(order);
      expect(store.get(ID(2))).toBeNull();
      expect(store.findBySignature(SIG(1))).toBeNull();
    });

    it("refuses to replace an order or to put one that is already signed", () => {
      const { clock, store } = setup();
      store.put(storedOrder(ID(1), clock.now()));
      expect(() => store.put(storedOrder(ID(1), clock.now()))).toThrow();
      expect(() => store.put({ ...storedOrder(ID(2), clock.now()), signature: SIG(2) })).toThrow();
      expect(store.get(ID(2))).toBeNull();
    });

    it("claims once: built → submitting, writing the signature and the signed bytes", () => {
      const { clock, store } = setup();
      store.put(storedOrder(ID(1), clock.now()));
      const wire = WIRE(1);
      const first = store.claimSubmit(ID(1), clock.now(), SIG(1), wire);
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.order.state).toBe("submitting");
      expect(first.order.signature).toBe(SIG(1));
      expect(first.order.signedWire).toEqual(wire);
      // The stored bytes are a copy: changing the caller's buffer changes nothing.
      wire[1] = 99;
      expect(store.get(ID(1))?.signedWire).toEqual(WIRE(1));
      expect(store.findBySignature(SIG(1))?.id).toBe(ID(1));
    });

    it("refuses a double claim, even with another signature", () => {
      const { clock, store } = setup();
      store.put(storedOrder(ID(1), clock.now()));
      expect(store.claimSubmit(ID(1), clock.now(), SIG(1), WIRE(1)).ok).toBe(true);
      const again = store.claimSubmit(ID(1), clock.now(), SIG(1), WIRE(1));
      expect(again).toMatchObject({ ok: false, reason: "state" });
      const other = store.claimSubmit(ID(1), clock.now(), SIG(2), WIRE(2));
      expect(other).toMatchObject({ ok: false, reason: "state" });
      expect(store.get(ID(1))?.signature).toBe(SIG(1));
      expect(store.findBySignature(SIG(2))).toBeNull();
    });

    it("refuses an expired claim and leaves the order built", () => {
      const { clock, store } = setup();
      store.put(storedOrder(ID(1), clock.now()));
      store.put(storedOrder(ID(2), clock.now()));
      clock.advance(SUITE_TICKET_MS - 1);
      expect(store.claimSubmit(ID(1), clock.now(), SIG(1), WIRE(1)).ok).toBe(true);
      clock.advance(1);
      const late = store.claimSubmit(ID(2), clock.now(), SIG(2), WIRE(2));
      expect(late).toMatchObject({ ok: false, reason: "expired" });
      expect(store.get(ID(2))).toMatchObject({ state: "built", signature: null });
    });

    it("answers not_found for an unknown order", () => {
      const { clock, store } = setup();
      const claim = store.claimSubmit(ID(9), clock.now(), SIG(9), WIRE(9));
      expect(claim).toEqual({ ok: false, reason: "not_found", order: null });
    });

    it("lets only one of two orders claim the same signature", () => {
      const { clock, store } = setup();
      store.put(storedOrder(ID(1), clock.now()));
      store.put(storedOrder(ID(2), clock.now()));
      expect(store.claimSubmit(ID(1), clock.now(), SIG(1), WIRE(1)).ok).toBe(true);
      expect(store.claimSubmit(ID(2), clock.now(), SIG(1), WIRE(1))).toMatchObject({
        ok: false,
        reason: "state",
      });
      expect(store.findBySignature(SIG(1))?.id).toBe(ID(1));
    });

    it("updates in place; never the id, message, signature or signed bytes", () => {
      const { clock, store } = setup();
      store.put(storedOrder(ID(1), clock.now()));
      store.claimSubmit(ID(1), clock.now(), SIG(1), WIRE(1));
      const next = store.update(ID(1), (o) => ({ ...o, state: "submitted" }));
      expect(next?.state).toBe("submitted");
      expect(store.get(ID(1))?.state).toBe("submitted");
      expect(() => store.update(ID(1), (o) => ({ ...o, id: ID(2) }))).toThrow();
      expect(() => store.update(ID(1), (o) => ({ ...o, signature: SIG(2) }))).toThrow();
      expect(() => store.update(ID(1), (o) => ({ ...o, signedWire: WIRE(2) }))).toThrow();
      expect(() => store.update(ID(1), (o) => ({ ...o, message: Uint8Array.of(9) }))).toThrow();
      expect(store.get(ID(1))?.signature).toBe(SIG(1));
      expect(store.update(ID(2), (o) => o)).toBeNull();
    });

    it("lists only submitting and submitted orders as in flight", () => {
      const { clock, store } = setup();
      const states: OrderState[] = ["built", "landed", "failed", "expired"];
      states.forEach((state, i) => {
        store.put(storedOrder(ID(i + 10), clock.now(), state));
      });
      store.put(storedOrder(ID(1), clock.now()));
      store.put(storedOrder(ID(2), clock.now()));
      store.claimSubmit(ID(1), clock.now(), SIG(1), WIRE(1));
      store.claimSubmit(ID(2), clock.now(), SIG(2), WIRE(2));
      store.update(ID(2), (o) => ({ ...o, state: "submitted" }));
      expect(store.inFlight().map((o) => o.id)).toEqual([ID(1), ID(2)]);
    });

    it("forgets an order after 24 hours, signature index included", () => {
      const { clock, store } = setup();
      store.put(storedOrder(ID(1), clock.now()));
      store.claimSubmit(ID(1), clock.now(), SIG(1), WIRE(1));
      clock.advance(ORDER_TTL_MS - 1);
      expect(store.get(ID(1))).not.toBeNull();
      clock.advance(1);
      expect(store.get(ID(1))).toBeNull();
      expect(store.findBySignature(SIG(1))).toBeNull();
      expect(store.inFlight()).toEqual([]);
      expect(store.update(ID(1), (o) => o)).toBeNull();
    });

    it("stays bounded, dropping the oldest order that is not in flight", () => {
      const { clock, store } = setup(3);
      store.put(storedOrder(ID(1), clock.now()));
      store.claimSubmit(ID(1), clock.now(), SIG(1), WIRE(1));
      store.put(storedOrder(ID(2), clock.now()));
      store.put(storedOrder(ID(3), clock.now()));
      store.put(storedOrder(ID(4), clock.now()));
      expect(store.get(ID(1))).not.toBeNull();
      expect(store.get(ID(2))).toBeNull();
      expect([3, 4].map((i) => store.get(ID(i))?.id)).toEqual([ID(3), ID(4)]);
    });

    it("refuses a new order when every stored order is in flight", () => {
      const { clock, store } = setup(2);
      for (const i of [1, 2]) {
        store.put(storedOrder(ID(i), clock.now()));
        store.claimSubmit(ID(i), clock.now(), SIG(i), WIRE(i));
      }
      expect(() => store.put(storedOrder(ID(3), clock.now()))).toThrow(/full/);
      expect(store.inFlight()).toHaveLength(2);
    });

    it("keeps times as given", () => {
      const { clock, store } = setup();
      const at = unixMs(clock.now() - 5);
      store.put(storedOrder(ID(1), at));
      expect(store.get(ID(1))?.createdAt).toBe(at);
    });
  });
}
