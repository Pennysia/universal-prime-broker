import { ApiError } from "@upb/core/model/errors";
import { createRpc } from "@upb/solana/rpc/client";
import { firstSignature } from "@upb/solana/rpc/send";
import { testUrl } from "@upb/solana/rpc/test-helpers";
import type { Sender } from "@upb/solana/send/sender";
import type { ParsedTx } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { StoredOrder } from "../../apis";
import { createSettler, SETTLE_INTERVAL_MS } from "./settler";
import { createMemoryOrderStore } from "./store";
import { NODE_UNHEALTHY_CODE } from "./submit/send";
import { verifyAndClaim } from "./submit/verify";
import { builtOrder } from "./testing-order";
import { applyEvent } from "./transition";

async function setup(
  count: number,
  options: {
    sender?: Sender | null;
    getTransactions: (signatures: readonly string[]) => Promise<(ParsedTx | null)[]>;
  },
) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const store = createMemoryOrderStore({ clock });
  const orders: StoredOrder[] = [];
  for (let i = 0; i < count; i += 1) {
    const built = await builtOrder(testKeypair(20 + i), clock, { store });
    const claim = await verifyAndClaim({ store, clock }, built.order.id, built.signed);
    if (claim.kind !== "claimed") throw new Error("expected a claim");
    const next = store.update(claim.order.id, (o) => applyEvent(o, { kind: "sent" }, clock.now()));
    if (next === null) throw new Error("lost");
    orders.push(next);
    clock.advance(1);
  }
  const lvbh = orders[0]?.lastValidBlockHeight ?? 0n;
  let height = lvbh - 10n;
  const node = fakeRpc({
    getSignatureStatuses: ([signatures]) => ({
      context: { slot: 1 },
      value: (signatures as string[]).map(() => null),
    }),
    getBlockHeight: () => Number(height),
    sendTransaction: ([b64]) => firstSignature(Buffer.from(b64 as string, "base64")),
  });
  const rpc = createRpc({
    url: testUrl("https://rpc.test/"),
    fetch: node.fetch,
    clock,
    log,
    timers,
  });
  const settler = createSettler({
    store,
    rpc: { ...rpc, getTransactions: options.getTransactions },
    sender: options.sender ?? null,
    programAt: () => () => null,
    clock,
    timers,
    log,
  });
  const step = async () => {
    timers.tick(SETTLE_INTERVAL_MS);
    await settler.drain();
  };
  return {
    store,
    orders,
    node,
    settler,
    step,
    setHeight: (h: bigint) => {
      height = h;
    },
  };
}

describe("settler fromLedger error isolation", () => {
  it.each([
    ["timeout", new ApiError("upstream_unavailable", "rpc", { reason: "timeout" })],
    ["unreachable", new ApiError("upstream_unavailable", "rpc", { reason: "unreachable" })],
    ["rate_limited", new ApiError("upstream_unavailable", "rpc", { reason: "rate_limited" })],
    ["backing_off", new ApiError("upstream_unavailable", "rpc", { reason: "backing_off" })],
    ["paced", new ApiError("budget_exhausted", "rpc", { reason: "paced" })],
    [
      "NodeUnhealthy -32005",
      new ApiError("upstream_unavailable", "rpc", {
        reason: "rpc_error",
        code: NODE_UNHEALTHY_CODE,
      }),
    ],
  ] as const)("does not fan out per signature on batch %s error", async (_label, error) => {
    const calls: string[][] = [];
    const s = await setup(4, {
      getTransactions: async (sigs) => {
        calls.push([...sigs]);
        throw error;
      },
    });
    const first = s.orders[0];
    if (first === undefined) throw new Error("no order");
    s.setHeight(first.lastValidBlockHeight + 1n);
    s.settler.wake();
    await s.step(); // final_read
    await s.step(); // triggers batch getTransactions
    expect(calls).toHaveLength(1);
    expect(calls[0]).toHaveLength(4);
    for (const o of s.orders) expect(s.store.get(o.id)?.state).toBe("submitted");
    await s.settler.stop();
  });

  it("isolates per-tx decode errors and bails out immediately if a single call hits rate_limited", async () => {
    const calls: string[][] = [];
    const s = await setup(4, {
      getTransactions: async (sigs) => {
        calls.push([...sigs]);
        if (sigs.length > 1) {
          throw new ApiError("upstream_unavailable", "unsafe", { reason: "amount_unsafe" });
        }
        // First single call succeeds (not in ledger -> expires); second hits 429 -> must bail!
        if (calls.length === 2) return [null];
        throw new ApiError("upstream_unavailable", "429", { reason: "rate_limited" });
      },
    });
    const first = s.orders[0];
    if (first === undefined) throw new Error("no order");
    s.setHeight(first.lastValidBlockHeight + 1n);
    s.settler.wake();
    await s.step();
    await s.step();
    // 1 batch + 1st single (ok) + 2nd single (rate_limited -> stop); 3rd & 4th never called.
    expect(calls).toHaveLength(3);
    expect(s.store.get(first.id)?.state).toBe("expired");
    for (const o of s.orders.slice(1)) expect(s.store.get(o.id)?.state).toBe("submitted");
    await s.settler.stop();
  });
});

describe("settler Sender resend fairness", () => {
  const recordingSender = () => {
    const sent: string[] = [];
    const sender: Sender = {
      origin: "https://sender.test",
      send: async (wire) => {
        const sig = firstSignature(wire);
        sent.push(sig);
        return sig;
      },
      counters: () => ({ calls: sent.length, rateLimited: 0, errors: 0 }),
    };
    return { sender, sent };
  };

  it("alternates Sender across 2 unseen orders instead of starving the second", async () => {
    const { sender, sent } = recordingSender();
    const s = await setup(2, { sender, getTransactions: async (sigs) => sigs.map(() => null) });
    const [a, b] = s.orders;
    if (a?.signature == null || b?.signature == null) throw new Error("missing orders");
    s.settler.wake();
    for (let i = 0; i < 4; i += 1) await s.step();
    expect(sent).toEqual([a.signature, b.signature, a.signature, b.signature]);
    await s.settler.stop();
  });

  it("rotates Sender through all 4 unseen orders across 4 ticks when count is a multiple of maxResends", async () => {
    const { sender, sent } = recordingSender();
    const s = await setup(4, { sender, getTransactions: async (sigs) => sigs.map(() => null) });
    s.settler.wake();
    for (let i = 0; i < 4; i += 1) await s.step();
    expect(sent).toHaveLength(4);
    expect(new Set(sent)).toEqual(new Set(s.orders.map((o) => o.signature)));
    await s.settler.stop();
  });
});
