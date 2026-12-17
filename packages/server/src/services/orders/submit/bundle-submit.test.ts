import { lamports } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { SENDER_MAX_MIN_TIP_LAMPORTS } from "@upb/solana/constants";
import { firstSignature } from "@upb/solana/rpc/send";
import type { Sender } from "@upb/solana/send/sender";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { builtOrder } from "../testing-order";
import { submitOrderBundle } from "./bundle-submit";
import { submitOrder } from "./submit";

const KEYS_A = testKeypair(41);
const KEYS_B = testKeypair(42);

function fakeSender(): Sender & { sent: Uint8Array[]; sentMax: Uint8Array[] } {
  const sent: Uint8Array[] = [];
  const sentMax: Uint8Array[] = [];
  return {
    origin: "https://sender.test",
    supportsMax: true,
    sent,
    sentMax,
    send: async (wire) => {
      sent.push(Uint8Array.from(wire));
      return firstSignature(wire);
    },
    sendMax: async (wire) => {
      sentMax.push(Uint8Array.from(wire));
      return firstSignature(wire);
    },
    counters: () => ({ calls: sent.length + sentMax.length, rateLimited: 0, errors: 0 }),
  };
}

describe("submitOrderBundle & MEV Protect routing", () => {
  it("submits 2 verified legs atomically via rpc.sendBundle and wakes settler", async () => {
    const clock = fixedClock();
    const log = captureLog();
    const leg1 = await builtOrder(KEYS_A, clock);
    clock.advance(1_000);
    const leg2 = await builtOrder(KEYS_A, clock, { store: leg1.store });
    const ctx2 = leg2.contexts.get(leg2.order.id);
    if (ctx2 !== null) leg1.contexts.put(leg2.order.id, ctx2);

    const bundlesSent: Uint8Array[][] = [];
    let woken = 0;
    const sender = fakeSender();

    const result = await submitOrderBundle(
      {
        store: leg1.store,
        contexts: leg1.contexts,
        rpc: {
          ...leg1.chain,
          sendBundle: async (wires) => {
            bundlesSent.push(wires.map((w) => Uint8Array.from(w)));
            return "jito_bundle_999";
          },
        },
        sender,
        clock,
        log,
        onSent: () => {
          woken += 1;
        },
      },
      [
        { orderId: leg1.order.id, signed: leg1.signed },
        { orderId: leg2.order.id, signed: leg2.signed },
      ],
    );

    expect(result.atomic).toBe(true);
    expect(result.bundleId).toBe("jito_bundle_999");
    expect(bundlesSent).toHaveLength(1);
    expect(bundlesSent[0]).toHaveLength(2);
    expect(result.orders.every((o) => o.state === "submitted")).toBe(true);
    expect(sender.sent).toHaveLength(0);
    expect(woken).toBe(1);
  });

  it("falls back cleanly to per-leg sendOwn when RPC does not implement sendBundle (-32601)", async () => {
    const clock = fixedClock();
    const log = captureLog();
    const leg1 = await builtOrder(KEYS_A, clock);
    clock.advance(1_000);
    const leg2 = await builtOrder(KEYS_A, clock, { store: leg1.store });
    const ctx2 = leg2.contexts.get(leg2.order.id);
    if (ctx2 !== null) leg1.contexts.put(leg2.order.id, ctx2);

    const sender = fakeSender();
    const result = await submitOrderBundle(
      {
        store: leg1.store,
        contexts: leg1.contexts,
        rpc: {
          ...leg1.chain,
          sendBundle: async () => {
            throw new ApiError("upstream_unavailable", "Method not found", {
              reason: "rpc_error",
              code: -32601,
            });
          },
        },
        sender,
        clock,
        log,
        onSent: () => {},
      },
      [
        { orderId: leg1.order.id, signed: leg1.signed },
        { orderId: leg2.order.id, signed: leg2.signed },
      ],
    );

    expect(result.atomic).toBe(false);
    expect(result.bundleId).toBeNull();
    expect(sender.sent).toHaveLength(2);
    expect(result.orders.every((o) => o.state === "submitted")).toBe(true);
  });

  it("aborts earlier claimed leg and sends nothing if second leg has tampered signature", async () => {
    const clock = fixedClock();
    const log = captureLog();
    const leg1 = await builtOrder(KEYS_A, clock);
    clock.advance(1_000);
    const leg2 = await builtOrder(KEYS_A, clock, { store: leg1.store });
    const ctx2 = leg2.contexts.get(leg2.order.id);
    if (ctx2 !== null) leg1.contexts.put(leg2.order.id, ctx2);

    const badSigned = Uint8Array.from(leg2.signed);
    badSigned[10] = (badSigned[10] ?? 0) ^ 0xff;
    let sendCalls = 0;

    await expect(
      submitOrderBundle(
        {
          store: leg1.store,
          contexts: leg1.contexts,
          rpc: {
            ...leg1.chain,
            sendBundle: async () => {
              sendCalls += 1;
              return "should_not_send";
            },
          },
          sender: fakeSender(),
          clock,
          log,
          onSent: () => {},
        },
        [
          { orderId: leg1.order.id, signed: leg1.signed },
          { orderId: leg2.order.id, signed: badSigned },
        ],
      ),
    ).rejects.toThrow(ApiError);

    expect(sendCalls).toBe(0);
    expect(leg1.store.get(leg1.order.id)?.state).toBe("failed");
    expect(leg1.store.get(leg1.order.id)?.failure).toBe("refused_before_send");
  });

  it("refuses bundles mixing different taker wallets", async () => {
    const clock = fixedClock();
    const legA = await builtOrder(KEYS_A, clock);
    clock.advance(1_000);
    const legB = await builtOrder(KEYS_B, clock, { store: legA.store });

    await expect(
      submitOrderBundle(
        {
          store: legA.store,
          contexts: legA.contexts,
          rpc: legA.chain,
          sender: fakeSender(),
          clock,
          log: captureLog(),
          onSent: () => {},
        },
        [
          { orderId: legA.order.id, signed: legA.signed },
          { orderId: legB.order.id, signed: legB.signed },
        ],
      ),
    ).rejects.toMatchObject({ code: "bad_request" });
  });

  it("routes submitOrder through sender.sendMax when context tip is MEV Protect (0.001 SOL)", async () => {
    const clock = fixedClock();
    const built = await builtOrder(KEYS_A, clock);
    const ctx = built.contexts.get(built.order.id);
    if (ctx === null) throw new Error("missing build context");
    // Override stored context tip to MEV Protect threshold (recheckSigned uses mocked sim result).
    built.contexts.put(built.order.id, { ...ctx, tip: SENDER_MAX_MIN_TIP_LAMPORTS });
    const sender = fakeSender();
    const order = await submitOrder(
      {
        store: built.store,
        contexts: built.contexts,
        rpc: {
          ...built.chain,
          // Adjust simulated wallet SOL delta to match 1_000_000n tip in checkEffects.
          simulateTransaction: async (wire, writable) => {
            const sim = await built.chain.simulateTransaction(wire, writable);
            const first = sim.accounts?.[0];
            if (first !== null && first !== undefined) {
              const delta = SENDER_MAX_MIN_TIP_LAMPORTS - ctx.tip;
              sim.accounts = [
                { ...first, lamports: lamports(first.lamports - delta) },
                ...(sim.accounts?.slice(1) ?? []),
              ];
            }
            return sim;
          },
        },
        sender,
        clock,
        log: captureLog(),
        onSent: () => {},
      },
      built.order.id,
      built.signed,
    );

    expect(order.state).toBe("submitted");
    expect(sender.sentMax).toHaveLength(1);
    expect(sender.sent).toHaveLength(0);
  });
});
