import { ApiError } from "@upb/core/model/errors";
import { addr } from "@upb/solana/balance/test-helpers";
import { LIGHTHOUSE_PROGRAM } from "@upb/solana/constants";
import { createRpc } from "@upb/solana/rpc/client";
import { firstSignature } from "@upb/solana/rpc/send";
import { testUrl } from "@upb/solana/rpc/test-helpers";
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
import { verifyAndClaim } from "./submit/verify";
import { builtOrder } from "./testing-order";
import { applyEvent } from "./transition";

type Status = { confirmationStatus: string; err: unknown } | null;

/** A landed transaction as the ledger returns it; the settler reads `failed`. */
function ledgerTx(signature: string, failed: boolean): ParsedTx {
  return {
    signature,
    slot: 360_000_000n,
    blockTime: null,
    version: 0,
    failed,
    feePayer: addr(1),
    signers: [addr(1)],
    balances: {
      accountKeys: [],
      preLamports: [],
      postLamports: [],
      preTokens: [],
      postTokens: [],
      fee: null,
    },
    instructions: [],
    inner: [],
    logs: [],
  };
}

async function setup(count = 1, options: { submitted?: boolean } = {}) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const store = createMemoryOrderStore({ clock });
  const orders: StoredOrder[] = [];
  let contexts = null as Awaited<ReturnType<typeof builtOrder>>["contexts"] | null;
  for (let i = 0; i < count; i += 1) {
    const built = await builtOrder(testKeypair(7 + i), clock, { store });
    const claim = await verifyAndClaim({ store, clock }, built.order.id, built.signed);
    if (claim.kind !== "claimed") throw new Error("expected a claim");
    const next =
      options.submitted === false
        ? claim.order
        : store.update(claim.order.id, (o) => applyEvent(o, { kind: "sent" }, clock.now()));
    if (next === null) throw new Error("lost");
    orders.push(next);
    contexts = built.contexts;
    clock.advance(1);
  }
  const lvbh = orders[0]?.lastValidBlockHeight ?? 0n;
  const chain = {
    height: lvbh - 10n,
    statuses: new Map<string, Status>(),
    failHeight: false,
    /** Runs while the status read is out (another path changing an order meanwhile). */
    duringRead: () => {},
    /** What the ledger (getTransactions) holds, by signature; null means unreadable. */
    ledger: new Map<string, ParsedTx>() as Map<string, ParsedTx> | null,
    ledgerReads: [] as string[][],
  };
  const node = fakeRpc({
    getSignatureStatuses: ([signatures]) => {
      chain.duringRead();
      return {
        context: { slot: 1 },
        value: (signatures as string[]).map((s) => {
          const status = chain.statuses.get(s) ?? null;
          return status === null ? null : { slot: 99, confirmations: null, ...status };
        }),
      };
    },
    getBlockHeight: () => {
      if (chain.failHeight) throw { code: -32005, message: "node is behind" };
      return Number(chain.height);
    },
    sendTransaction: ([b64]) => firstSignature(Buffer.from(b64 as string, "base64")),
  });
  const rpc = createRpc({
    url: testUrl("https://rpc.test/"),
    fetch: node.fetch,
    clock,
    log,
    timers,
  });
  const landed: StoredOrder[] = [];
  // The ledger lookup answers from `chain.ledger` (a landed transaction's fields are tested in
  // the RPC client; the settler reads only whether it was found and whether it failed).
  const getTransactions = async (signatures: readonly string[]) => {
    chain.ledgerReads.push([...signatures]);
    const { ledger } = chain;
    if (ledger === null) throw new ApiError("upstream_unavailable", "down");
    return signatures.map((sig) => ledger.get(sig) ?? null);
  };
  const settler = createSettler({
    store,
    rpc: { ...rpc, getTransactions },
    sender: null,
    programAt: (id) => contexts?.programAt(id) ?? (() => null),
    clock,
    timers,
    log,
    onLanded: (o) => landed.push(o),
  });
  const step = async () => {
    timers.tick(SETTLE_INTERVAL_MS);
    await settler.drain();
  };
  const methods = () => node.calls.map((c) => c.method);
  return { clock, timers, store, orders, chain, node, settler, step, landed, methods, contexts };
}

describe("settler", () => {
  it("lands a confirmed order once and then stops ticking", async () => {
    const s = await setup();
    const [order] = s.orders;
    if (order?.signature == null) throw new Error("no order");
    s.settler.wake();
    s.chain.statuses.set(order.signature, { confirmationStatus: "confirmed", err: null });
    await s.step();
    expect(s.store.get(order.id)).toMatchObject({ state: "landed", settledAt: s.clock.now() });
    expect(s.landed.map((o) => o.id)).toEqual([order.id]);
    expect(s.methods()).toEqual(["getSignatureStatuses", "getBlockHeight"]);
    expect(s.settler.running()).toBe(false);
    expect(s.timers.pending()).toBe(0);
  });

  it("fails an order whose guard stopped it on chain, as min_not_met", async () => {
    const s = await setup();
    const [order] = s.orders;
    if (order?.signature == null) throw new Error("no order");
    const programs = s.contexts?.get(order.id)?.programs ?? [];
    const guard = programs.indexOf(LIGHTHOUSE_PROGRAM);
    expect(guard).toBeGreaterThan(0);
    s.chain.statuses.set(order.signature, {
      confirmationStatus: "confirmed",
      err: { InstructionError: [guard, { Custom: 6001 }] },
    });
    s.settler.wake();
    await s.step();
    expect(s.store.get(order.id)).toMatchObject({ state: "failed", failure: "min_not_met" });
    expect(s.landed).toEqual([]);
  });

  it("resends the same bytes while unseen, reads once more past the height, then expires", async () => {
    const s = await setup();
    const [order] = s.orders;
    s.settler.wake();
    await s.step();
    expect(s.methods()).toEqual(["getSignatureStatuses", "getBlockHeight", "sendTransaction"]);
    const resent = s.node.calls.find((c) => c.method === "sendTransaction")?.params[0];
    expect(resent).toBe(Buffer.from(order?.signedWire ?? []).toString("base64"));
    s.chain.height = (order?.lastValidBlockHeight ?? 0n) + 1n;
    s.node.calls.length = 0;
    await s.step();
    // Past the height: no resend, and not expired yet (one more read first).
    expect(s.methods()).toEqual(["getSignatureStatuses", "getBlockHeight"]);
    expect(s.store.get(order?.id ?? "")?.state).toBe("submitted");
    await s.step();
    expect(s.store.get(order?.id ?? "")).toMatchObject({ state: "expired", failure: null });
    expect(s.settler.running()).toBe(false);
  });

  it("lands an order confirmed in the last block, seen on the final read", async () => {
    const s = await setup();
    const [order] = s.orders;
    if (order?.signature == null) throw new Error("no order");
    s.chain.height = order.lastValidBlockHeight + 1n;
    s.settler.wake();
    await s.step();
    expect(s.store.get(order.id)?.state).toBe("submitted");
    s.chain.statuses.set(order.signature, { confirmationStatus: "confirmed", err: null });
    await s.step();
    expect(s.store.get(order.id)?.state).toBe("landed");
  });

  it("expires only after the ledger has no transaction either", async () => {
    const s = await setup();
    const [order] = s.orders;
    if (order?.signature == null) throw new Error("no order");
    s.chain.height = order.lastValidBlockHeight + 1n;
    s.settler.wake();
    await s.step();
    expect(s.chain.ledgerReads).toEqual([]);
    await s.step();
    expect(s.chain.ledgerReads).toEqual([[order.signature]]);
    expect(s.store.get(order.id)?.state).toBe("expired");
  });

  it("lands an order whose status left the node's cache while every read failed", async () => {
    const s = await setup();
    const [order] = s.orders;
    if (order?.signature == null) throw new Error("no order");
    // Reads come back long past the height; the status cache no longer has the signature.
    s.chain.height = order.lastValidBlockHeight + 300n;
    s.chain.ledger?.set(order.signature, ledgerTx(order.signature, false));
    s.settler.wake();
    await s.step();
    await s.step();
    expect(s.store.get(order.id)?.state).toBe("landed");
    expect(s.landed.map((o) => o.id)).toEqual([order.id]);
  });

  it("fails an order the ledger shows failed, as chain_error", async () => {
    const s = await setup();
    const [order] = s.orders;
    if (order?.signature == null) throw new Error("no order");
    s.chain.height = order.lastValidBlockHeight + 300n;
    s.chain.ledger?.set(order.signature, ledgerTx(order.signature, true));
    s.settler.wake();
    await s.step();
    await s.step();
    expect(s.store.get(order.id)).toMatchObject({ state: "failed", failure: "chain_error" });
  });

  it("never expires an order while the ledger cannot be read, and settles the rest", async () => {
    const s = await setup(2);
    const [order, other] = s.orders;
    if (order?.signature == null || other?.signature == null) throw new Error("no orders");
    s.chain.height = order.lastValidBlockHeight + 300n;
    s.chain.ledger = null;
    s.settler.wake();
    await s.step();
    s.chain.statuses.set(other.signature, { confirmationStatus: "confirmed", err: null });
    await s.step();
    await s.step();
    expect(s.store.get(order.id)?.state).toBe("submitted");
    expect(s.store.get(other.id)?.state).toBe("landed");
    s.chain.ledger = new Map();
    await s.step();
    expect(s.store.get(order.id)?.state).toBe("expired");
  });

  it("waits on a processed status without resending or failing", async () => {
    const s = await setup();
    const [order] = s.orders;
    if (order?.signature == null) throw new Error("no order");
    s.chain.statuses.set(order.signature, {
      confirmationStatus: "processed",
      err: { InstructionError: [3, { Custom: 1 }] },
    });
    s.settler.wake();
    await s.step();
    expect(s.store.get(order.id)?.state).toBe("submitted");
    expect(s.methods()).not.toContain("sendTransaction");
  });

  it("reads every order in one status call and one height call per tick", async () => {
    const s = await setup(3);
    s.settler.wake();
    await s.step();
    expect(s.methods().filter((m) => m === "getSignatureStatuses")).toHaveLength(1);
    expect(s.methods().filter((m) => m === "getBlockHeight")).toHaveLength(1);
    const asked = s.node.calls.find((c) => c.method === "getSignatureStatuses")?.params[0];
    expect(asked).toEqual(s.orders.map((o) => o.signature));
  });

  it("never resends a submitting order (its submit request is sending it)", async () => {
    const s = await setup(1, { submitted: false });
    s.settler.wake();
    await s.step();
    expect(s.methods()).toEqual(["getSignatureStatuses", "getBlockHeight"]);
    expect(s.store.get(s.orders[0]?.id ?? "")?.state).toBe("submitting");
  });

  it("changes nothing when the chain cannot be read, and keeps ticking", async () => {
    const s = await setup();
    s.chain.failHeight = true;
    s.settler.wake();
    await s.step();
    expect(s.store.get(s.orders[0]?.id ?? "")?.state).toBe("submitted");
    expect(s.settler.running()).toBe(true);
    await s.settler.stop();
    expect(s.timers.pending()).toBe(0);
  });

  it("leaves an order that settled elsewhere during the read, and settles the rest", async () => {
    const s = await setup(2, { submitted: false });
    const [first, second] = s.orders;
    if (first?.signature == null || second?.signature == null) throw new Error("no orders");
    for (const o of [first, second]) {
      s.chain.statuses.set(o.signature ?? "", { confirmationStatus: "confirmed", err: null });
    }
    // While the read is out, the first order's own submit request finishes it.
    s.chain.duringRead = () => {
      s.store.update(first.id, (o) => applyEvent(o, { kind: "send_refused" }, s.clock.now()));
    };
    s.settler.wake();
    await s.step();
    expect(s.store.get(first.id)).toMatchObject({ state: "failed", failure: "send_refused" });
    expect(s.store.get(second.id)?.state).toBe("landed");
    expect(s.landed.map((o) => o.id)).toEqual([second.id]);
  });

  it("stays idle with nothing in flight and wakes again on demand", async () => {
    const s = await setup(0);
    s.settler.wake();
    await s.step();
    expect(s.node.calls).toEqual([]);
    expect(s.settler.running()).toBe(false);
    s.settler.wake();
    expect(s.settler.running()).toBe(true);
  });
});
