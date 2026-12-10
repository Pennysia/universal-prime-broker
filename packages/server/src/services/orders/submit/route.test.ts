import { decode } from "@upb/core/contract/codec";
import { OrderViewSchema } from "@upb/core/contract/order";
import { encodeBase64 } from "@upb/core/contract/transaction";
import { base58Encode } from "@upb/core/model/base58";
import { TICKET_TTL_MS } from "@upb/core/model/order";
import { firstSignature } from "@upb/solana/rpc/send";
import type { Sender } from "@upb/solana/send/sender";
import { editToken } from "@upb/solana/tx/testing-sim";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, jsonPost, routeHarness } from "../../../http/testing";
import { submitRoute } from "../routes";
import { FLOOR } from "../testing";
import { builtOrder, signWire } from "../testing-order";
import { simResultOf } from "../testing-world";
import { applyEvent } from "../transition";
import { viewOf } from "../view";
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
  const route = submitRoute(async (id, signed, now) =>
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
      ),
      now,
    ),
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
});
