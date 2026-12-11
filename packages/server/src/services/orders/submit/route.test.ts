import { decode } from "@upb/core/contract/codec";
import { OrderViewSchema } from "@upb/core/contract/order";
import { encodeBase64 } from "@upb/core/contract/transaction";
import { base58Encode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import { TICKET_TTL_MS } from "@upb/core/model/order";
import { firstSignature } from "@upb/solana/rpc/send";
import type { Broadcast } from "@upb/solana/send/broadcast";
import type { Sender } from "@upb/solana/send/sender";
import { editToken } from "@upb/solana/tx/testing-sim";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, jsonPost, routeHarness } from "../../../http/testing";
import { buildRoute, MAX_IN_FLIGHT_PER_WALLET, submitRoute } from "../routes";
import { FLOOR, OFFER_ID, QUOTE_ID } from "../testing";
import { builtOrder, signWire } from "../testing-order";
import { simResultOf } from "../testing-world";
import { applyEvent } from "../transition";
import { viewOf } from "../view";
import { NODE_UNHEALTHY_CODE, sendOutcome } from "./send";
import { submitOrder } from "./submit";

const KEYS = testKeypair();

function fakeSender(): Sender & { sent: Uint8Array[] } {
  const sent: Uint8Array[] = [];
  return {
    origin: "https://sender.test",
    sent,
    send: async (wire) => {
      sent.push(Uint8Array.from(wire));
      return firstSignature(wire);
    },
    counters: () => ({ calls: sent.length, rateLimited: 0, errors: 0 }),
  };
}

async function setup() {
  const clock = fixedClock();
  const log = captureLog();
  const built = await builtOrder(KEYS, clock);
  const sender = fakeSender();
  let woken = 0;
  const route = submitRoute(
    async (id, signed, now, signal) =>
      viewOf(
        await submitOrder(
          {
            store: built.store,
            contexts: built.contexts,
            rpc: built.chain,
            sender,
            clock,
            log,
            onSent: () => {
              woken += 1;
            },
          },
          id,
          signed,
          signal,
        ),
        now,
      ),
    { store: built.store },
  );
  const app = routeHarness(route, { clock, log, timers: fakeTimers(clock) });
  const submit = (bytes: Uint8Array = built.signed, id = built.order.id) =>
    app.fetch(jsonPost(`/api/v1/orders/${id}/submit`, { signedTransaction: encodeBase64(bytes) }));
  return { ...built, clock, sender, app, submit, route, woken: () => woken };
}

async function view(response: Response) {
  const parsed = decode(OrderViewSchema, await response.text());
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return parsed.value;
}

function flip(bytes: Uint8Array, at: number, mask = 1): Uint8Array {
  const copy = Uint8Array.from(bytes);
  const i = at < 0 ? copy.length + at : at;
  copy[i] = (copy[i] ?? 0) ^ mask;
  return copy;
}

describe("POST /api/v1/orders/:id/submit", () => {
  it("verifies, re-simulates, sends our bytes to both sinks and answers submitted", async () => {
    const { submit, chain, sender, signed, signature, order, woken, clock } = await setup();
    const response = await submit();
    expect(response.status).toBe(200);
    const body = await view(response);
    expect(body).toMatchObject({
      orderId: order.id,
      state: "submitted",
      signature: base58Encode(signature),
      submittedAt: clock.now(),
      failure: null,
    });
    expect(chain.count("simulateTransaction")).toBe(1);
    expect(chain.sent).toEqual([signed]);
    expect(sender.sent).toEqual([signed]);
    expect(woken()).toBe(1);
  });

  it("answers a repeat with the same view and sends nothing again", async () => {
    const { submit, chain, sender, woken } = await setup();
    const first = await view(await submit());
    const second = await view(await submit());
    expect(second).toEqual(first);
    expect(chain.count("sendTransaction")).toBe(1);
    expect(chain.count("simulateTransaction")).toBe(1);
    expect(sender.sent).toHaveLength(1);
    expect(woken()).toBe(1);
  });

  it("keeps an order the settler landed while our send was still in flight", async () => {
    const { submit, sender, store, order, clock } = await setup();
    const send = sender.send;
    // Sender hangs; meanwhile the RPC copy confirms and the settler's tick lands the order.
    sender.send = async (wire) => {
      store.update(order.id, (o) => applyEvent(o, { kind: "confirmed" }, clock.now()));
      return send(wire);
    };
    const response = await submit();
    expect(response.status).toBe(200);
    expect(await view(response)).toMatchObject({ state: "landed", failure: null });
    expect(store.get(order.id)?.state).toBe("landed");
  });

  it("sends nothing for bytes the chain already has, and wakes the settler", async () => {
    const { submit, chain, sender, store, order, woken } = await setup();
    const honest = chain.simulate;
    chain.simulate = (w, r) => ({ ...honest(w, r), err: { raw: '"AlreadyProcessed"' } });
    const response = await submit();
    expect(response.status).toBe(200);
    expect(await view(response)).toMatchObject({ state: "submitting", failure: null });
    expect(store.get(order.id)?.failure).toBeNull();
    expect(chain.count("sendTransaction")).toBe(0);
    expect(sender.sent).toEqual([]);
    expect(woken()).toBe(1);
  });

  it("declares 10 per client per minute, concurrency 4 and an 8 s deadline", async () => {
    const { route } = await setup();
    expect(route.limit?.perClient.perMinute).toBe(10);
    expect(route.limit?.global?.concurrency).toBe(4);
    expect(route.deadlineMs).toBe(8_000);
  });

  const other = testKeypair(8);
  const attacks: [string, (b: Uint8Array, m: Uint8Array) => Uint8Array, number, string][] = [
    ["a trailing byte", (b) => Uint8Array.of(...b, 0), 400, "message_mismatch"],
    ["one changed message byte", (b) => flip(b, -1), 400, "message_mismatch"],
    [
      "a second signature",
      (b) => Uint8Array.of(2, ...b.subarray(1, 65), ...b.subarray(1, 65), ...b.subarray(65)),
      400,
      "bad_request",
    ],
    ["a flipped signature bit", (b) => flip(b, 10), 400, "signature_invalid"],
    ["another wallet's signature", (_b, m) => signWire(other, m), 400, "signature_invalid"],
    [
      "an unsigned ticket",
      (_b, m) => Uint8Array.of(1, ...new Uint8Array(64), ...m),
      400,
      "bad_request",
    ],
  ];

  it.each(attacks)("refuses %s and sends nothing", async (_name, attack, status, code) => {
    const { submit, chain, sender, store, order, signed } = await setup();
    const response = await submit(attack(signed, order.message));
    expect(response.status).toBe(status);
    expect(await errorCode(response)).toBe(code);
    expect(store.get(order.id)).toMatchObject({ state: "built", signature: null });
    expect(chain.calls).toEqual([]);
    expect(sender.sent).toEqual([]);
  });

  it("refuses an expired ticket with 410 and an unknown order with 404", async () => {
    const { submit, clock } = await setup();
    expect(await errorCode(await submit(undefined, "o_unknownorder000000000"))).toBe("not_found");
    expect((await submit(undefined, "bad id!")).status).toBe(404);
    clock.advance(TICKET_TTL_MS);
    const late = await submit();
    expect(late.status).toBe(410);
    expect(await errorCode(late)).toBe("order_expired");
  });

  it("answers a moved market with simulation_failed, sent: false, and the order failed", async () => {
    const { submit, chain, sender, store, order, contexts } = await setup();
    const output = contexts.get(order.id)?.accounts.output;
    chain.simulate = (w, requested) => {
      const post = chain.postFor(w);
      if (output !== undefined) editToken(post, output, (s) => ({ ...s, amount: FLOOR - 1n }));
      return simResultOf(chain.pre, post, w, requested);
    };
    const response = await submit();
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string; detail: unknown } };
    expect(body.error).toMatchObject({ code: "simulation_failed", detail: { sent: false } });
    expect(store.get(order.id)?.failure).toBe("refused_before_send");
    expect(chain.count("sendTransaction")).toBe(0);
    expect(sender.sent).toEqual([]);
    // A repeat after a refusal is answered with the failed order, never sent.
    const again = await view(await submit());
    expect(again).toMatchObject({ state: "failed", failure: "refused_before_send" });
    expect(chain.count("sendTransaction")).toBe(0);
  });

  it("treats AlreadyProcessed and -32005 NodeUnhealthy as ambiguous sent rather than refused", async () => {
    const unhealthy = new ApiError("upstream_unavailable", "node behind", {
      reason: "rpc_error",
      code: NODE_UNHEALTHY_CODE,
    });
    const alreadyInDetail = new ApiError("upstream_unavailable", "rpc error", {
      reason: "rpc_error",
      code: -32002,
      err: "AlreadyProcessed",
    });
    const alreadyInMsg = new ApiError(
      "upstream_unavailable",
      "This transaction has already been processed",
      { reason: "rpc_error", code: -32002 },
    );
    const result = (rpc: Broadcast["rpc"], sender: Broadcast["sender"]): Broadcast => ({
      signature: "s",
      accepted: false,
      rpc,
      sender,
    });
    expect(sendOutcome(result({ ok: false, error: unhealthy }, null))).toBe("sent");
    expect(
      sendOutcome(result({ ok: false, error: unhealthy }, { ok: false, error: unhealthy })),
    ).toBe("sent");
    expect(sendOutcome(result({ ok: false, error: alreadyInDetail }, null))).toBe("sent");
    expect(sendOutcome(result({ ok: false, error: alreadyInMsg }, null))).toBe("sent");

    // End-to-end: both sinks answer -32005 -> order stays submitted and settler is woken.
    const { submit, chain, sender, store, order, woken } = await setup();
    chain.sendTransaction = async () => {
      throw unhealthy;
    };
    sender.send = async () => {
      throw unhealthy;
    };
    const response = await submit();
    expect(response.status).toBe(200);
    expect(await view(response)).toMatchObject({ state: "submitted", failure: null });
    expect(store.get(order.id)?.state).toBe("submitted");
    expect(woken()).toBe(1);
  });

  it("does not broadcast stale bytes when the submit signal aborts during recheckSigned", async () => {
    const { clock, store, contexts, chain, sender, order, signed } = await setup();
    const control = new AbortController();
    const origSim = chain.simulateTransaction.bind(chain);
    chain.simulateTransaction = async (wire, requested) => {
      const res = await origSim(wire, requested);
      control.abort();
      return res;
    };
    let woken = 0;
    await expect(
      submitOrder(
        {
          store,
          contexts,
          rpc: chain,
          sender,
          clock,
          log: captureLog(),
          onSent: () => {
            woken += 1;
          },
        },
        order.id,
        signed,
        control.signal,
      ),
    ).rejects.toMatchObject({ code: "deadline_exceeded", detail: { sent: false } });
    expect(chain.count("sendTransaction")).toBe(0);
    expect(sender.sent).toEqual([]);
    expect(woken).toBe(0);
    expect(store.get(order.id)).toMatchObject({ state: "failed", failure: "refused_before_send" });
  });

  it("does not broadcast when order leaves submitting during recheckSigned", async () => {
    const { clock, store, contexts, chain, sender, order, signed } = await setup();
    const origSim = chain.simulateTransaction.bind(chain);
    chain.simulateTransaction = async (wire, requested) => {
      const res = await origSim(wire, requested);
      store.update(order.id, (o) => applyEvent(o, { kind: "confirmed" }, clock.now()));
      return res;
    };
    const result = await submitOrder(
      {
        store,
        contexts,
        rpc: chain,
        sender,
        clock,
        log: captureLog(),
        onSent: () => {},
      },
      order.id,
      signed,
    );
    expect(result.state).toBe("landed");
    expect(chain.count("sendTransaction")).toBe(0);
    expect(sender.sent).toEqual([]);
  });

  it("caps concurrent in-flight orders per wallet on submit and build while allowing repeats and other wallets", async () => {
    const clock = fixedClock();
    const log = captureLog();
    const first = await builtOrder(KEYS, clock);
    const { store } = first;
    const extraOrders = [first];
    for (let i = 1; i <= MAX_IN_FLIGHT_PER_WALLET; i += 1) {
      clock.advance(1);
      extraOrders.push(await builtOrder(KEYS, clock, { store }));
    }
    clock.advance(1);
    const otherOrder = await builtOrder(other, clock, { store });
    const byId = new Map([...extraOrders, otherOrder].map((b) => [b.order.id, b]));
    const sender = fakeSender();
    const route = submitRoute(
      async (id, signed, now, signal) => {
        const entry = byId.get(id);
        if (entry === undefined) throw new Error("missing order");
        return viewOf(
          await submitOrder(
            {
              store,
              contexts: entry.contexts,
              rpc: entry.chain,
              sender,
              clock,
              log,
              onSent: () => {},
            },
            id,
            signed,
            signal,
          ),
          now,
        );
      },
      { store },
    );
    const app = routeHarness(route, { clock, log, timers: fakeTimers(clock) });
    const post = (b: { order: { id: string }; signed: Uint8Array }, peer: string) =>
      app.fetch(
        jsonPost(`/api/v1/orders/${b.order.id}/submit`, {
          signedTransaction: encodeBase64(b.signed),
        }),
        peer,
      );

    // First MAX_IN_FLIGHT_PER_WALLET orders succeed.
    for (let i = 0; i < MAX_IN_FLIGHT_PER_WALLET; i += 1) {
      const target = extraOrders[i];
      if (target === undefined) throw new Error("missing");
      expect((await post(target, `198.51.100.${i + 1}`)).status).toBe(200);
    }
    // The 4th order for the same wallet is refused with 429 rate_limited.
    const fourth = extraOrders[MAX_IN_FLIGHT_PER_WALLET];
    if (fourth === undefined) throw new Error("missing");
    const refused = await post(fourth, "198.51.100.40");
    expect(refused.status).toBe(429);
    expect(await errorCode(refused)).toBe("rate_limited");
    // Repeat submit of an already-submitted order still passes.
    expect((await post(first, "198.51.100.41")).status).toBe(200);
    // Another wallet is unaffected.
    expect((await post(otherOrder, "198.51.100.42")).status).toBe(200);

    // buildRoute also refuses the saturated wallet while allowing another wallet.
    const bRoute = buildRoute(
      async () => {
        throw new ApiError("quote_expired", "stub");
      },
      { store },
    );
    const bApp = routeHarness(bRoute, { clock, log, timers: fakeTimers(clock) });
    const saturated = await bApp.fetch(
      jsonPost("/api/v1/orders", { quoteId: QUOTE_ID, offerId: OFFER_ID, taker: KEYS.wallet }),
      "198.51.100.50",
    );
    expect(saturated.status).toBe(429);
    expect(await errorCode(saturated)).toBe("rate_limited");
    const freeWallet = await bApp.fetch(
      jsonPost("/api/v1/orders", { quoteId: QUOTE_ID, offerId: OFFER_ID, taker: other.wallet }),
      "198.51.100.51",
    );
    expect(freeWallet.status).toBe(409);
  });

  it("refcounts concurrent submits for the same order so a fast-failing duplicate does not bypass the wallet cap", async () => {
    const clock = fixedClock();
    const log = captureLog();
    const first = await builtOrder(KEYS, clock);
    const { store } = first;
    const orders = [first];
    for (let i = 1; i <= MAX_IN_FLIGHT_PER_WALLET; i += 1) {
      clock.advance(1);
      orders.push(await builtOrder(KEYS, clock, { store }));
    }
    const byId = new Map(orders.map((b) => [b.order.id, b]));
    const sender = fakeSender();
    const o1 = orders[MAX_IN_FLIGHT_PER_WALLET - 1];
    const o2 = orders[MAX_IN_FLIGHT_PER_WALLET];
    if (o1 === undefined || o2 === undefined) throw new Error("missing orders");

    let releaseFirstO1!: () => void;
    let firstO1Entered!: () => void;
    const firstO1Started = new Promise<void>((resolve) => {
      firstO1Entered = resolve;
    });
    let o1Calls = 0;

    const route = submitRoute(
      async (id, signed, now, signal) => {
        const entry = byId.get(id);
        if (entry === undefined) throw new Error("missing order");
        if (id === o1.order.id) {
          o1Calls += 1;
          // Request 1 pauses before claimSubmit (order stays state="built").
          if (o1Calls === 1) {
            firstO1Entered();
            await new Promise<void>((resolve) => {
              releaseFirstO1 = resolve;
            });
          }
        }
        return viewOf(
          await submitOrder(
            {
              store,
              contexts: entry.contexts,
              rpc: entry.chain,
              sender,
              clock,
              log,
              onSent: () => {},
            },
            id,
            signed,
            signal,
          ),
          now,
        );
      },
      { store },
    );
    const app = routeHarness(route, { clock, log, timers: fakeTimers(clock) });
    const post = (id: string, bytes: Uint8Array, peer: string) =>
      app.fetch(
        jsonPost(`/api/v1/orders/${id}/submit`, { signedTransaction: encodeBase64(bytes) }),
        peer,
      );

    // Fill 2 of 3 in-flight slots.
    for (let i = 0; i < MAX_IN_FLIGHT_PER_WALLET - 1; i += 1) {
      const target = orders[i];
      if (target === undefined) throw new Error("missing");
      expect((await post(target.order.id, target.signed, `198.51.100.${i + 1}`)).status).toBe(200);
    }

    // Request 1 for o1 enters and pauses before claimSubmit.
    const req1 = post(o1.order.id, o1.signed, "198.51.100.10");
    await firstO1Started;

    // Request 2 for o1 posts invalid signature bytes and fails fast.
    const req2 = await post(o1.order.id, flip(o1.signed, 10), "198.51.100.11");
    expect(req2.status).toBe(400);
    expect(await errorCode(req2)).toBe("signature_invalid");

    // While Request 1 is still pending, o2 must still see 3 active slots and be refused.
    const req3 = await post(o2.order.id, o2.signed, "198.51.100.12");
    expect(req3.status).toBe(429);
    expect(await errorCode(req3)).toBe("rate_limited");

    // Releasing Request 1 completes o1 (3 total in-flight, never 4).
    releaseFirstO1();
    expect((await req1).status).toBe(200);
    expect(store.inFlight()).toHaveLength(MAX_IN_FLIGHT_PER_WALLET);
  });
});
