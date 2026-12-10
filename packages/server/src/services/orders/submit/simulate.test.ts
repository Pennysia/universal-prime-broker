import { ApiError } from "@upb/core/model/errors";
import { addr } from "@upb/solana/balance/test-helpers";
import { tokenAccount } from "@upb/solana/tx/testing";
import { editToken } from "@upb/solana/tx/testing-sim";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { createContextBook } from "../context";
import { FLOOR } from "../testing";
import { builtOrder } from "../testing-order";
import { DELIVERED, simResultOf } from "../testing-world";
import { applyEvent } from "../transition";
import { recheckSigned } from "./simulate";
import { verifyAndClaim } from "./verify";

const KEYS = testKeypair();

async function claimed() {
  const clock = fixedClock();
  const built = await builtOrder(KEYS, clock);
  const result = await verifyAndClaim({ store: built.store, clock }, built.order.id, built.signed);
  if (result.kind !== "claimed") throw new Error("expected a claim");
  const deps = { rpc: built.chain, store: built.store, contexts: built.contexts, clock };
  const context = built.contexts.get(built.order.id);
  if (context === null) throw new Error("no context");
  return { ...built, clock, deps, wire: result.wire, order: result.order, context };
}

async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (thrown) {
    if (thrown instanceof ApiError) return thrown;
    throw thrown;
  }
  throw new Error("expected a refusal");
}

describe("recheckSigned", () => {
  it("simulates the signed bytes once and passes the same effects check", async () => {
    const { deps, order, wire, chain, context } = await claimed();
    const outcome = await recheckSigned(deps, order, wire);
    expect(outcome).toMatchObject({ kind: "checked", effects: { delivered: DELIVERED } });
    const sims = chain.calls.filter((c) => c.method === "simulateTransaction");
    expect(sims).toHaveLength(1);
    expect(sims[0]?.args).toEqual([wire, context.writable]);
    expect(chain.count("sendTransaction")).toBe(0);
  });

  it("reads the pre-state again first, in one call over the simulated accounts", async () => {
    const { deps, order, wire, chain, context } = await claimed();
    await recheckSigned(deps, order, wire);
    expect(chain.calls.map((c) => c.method)).toEqual([
      "getMultipleAccounts",
      "simulateTransaction",
    ]);
    expect(chain.calls[0]?.args).toEqual([context.writable]);
  });

  it("measures this swap alone when a wallet account changed since the build", async () => {
    const { deps, order, wire, chain, store, context } = await claimed();
    // After the build an incoming transfer opened the wallet's USDC account with 5 USDC.
    const { output, wallet, buy } = context.accounts;
    chain.pre.set(
      output,
      tokenAccount(output, { mint: buy.mint, owner: wallet, amount: 5_000_000n }),
    );
    const outcome = await recheckSigned(deps, order, wire);
    expect(outcome).toMatchObject({
      kind: "checked",
      effects: { delivered: DELIVERED, outputDelta: DELIVERED },
    });
    expect(store.get(order.id)?.state).toBe("submitting");
  });

  it("fails closed when the pre-state read is short, and simulates nothing", async () => {
    const { deps, order, wire, chain, store } = await claimed();
    chain.getMultipleAccounts = async () => [];
    const error = await refusal(recheckSigned(deps, order, wire));
    expect(error.detail).toMatchObject({ reason: "pre_state_missing", sent: false });
    expect(store.get(order.id)?.failure).toBe("refused_before_send");
    expect(chain.count("simulateTransaction")).toBe(0);
  });

  it("refuses a moved market: failed refused_before_send, and the error says not sent", async () => {
    const { deps, order, wire, chain, store, context } = await claimed();
    // Since the build the pool moved: the swap now delivers one unit below the floor.
    chain.simulate = (w, requested) => {
      const post = chain.postFor(w);
      editToken(post, context.accounts.output, (s) => ({ ...s, amount: FLOOR - 1n }));
      return simResultOf(chain.pre, post, w, requested);
    };
    const error = await refusal(recheckSigned(deps, order, wire));
    expect(error.code).toBe("simulation_failed");
    expect(error.detail).toMatchObject({ reason: "below_floor", sent: false });
    expect(error.message).toMatch(/nothing was sent/);
    expect(store.get(order.id)).toMatchObject({
      state: "failed",
      failure: "refused_before_send",
      settledAt: deps.clock.now(),
    });
    expect(chain.count("sendTransaction")).toBe(0);
  });

  it("refuses a guard that would now fail on chain", async () => {
    const { deps, order, wire, chain, store } = await claimed();
    const honest = chain.simulate;
    chain.simulate = (w, r) => ({
      ...honest(w, r),
      err: { instructionIndex: 6, custom: 6001, raw: "x" },
    });
    const error = await refusal(recheckSigned(deps, order, wire));
    expect(error.code).toBe("simulation_failed");
    expect(error.detail?.["sent"]).toBe(false);
    expect(store.get(order.id)?.failure).toBe("refused_before_send");
  });

  it("refuses a swap that now leaves a delegate on the output", async () => {
    const { deps, order, wire, chain, context } = await claimed();
    chain.simulate = (w, requested) => {
      const post = chain.postFor(w);
      editToken(post, context.accounts.output, (s) => ({
        ...s,
        delegate: addr(66),
        delegatedAmount: 1n,
      }));
      return simResultOf(chain.pre, post, w, requested);
    };
    const error = await refusal(recheckSigned(deps, order, wire));
    expect(error.detail).toMatchObject({ reason: "delegate", sent: false });
  });

  it("fails closed when the simulation is unavailable, and sends nothing", async () => {
    const { deps, order, wire, chain, store } = await claimed();
    chain.simulate = () => {
      throw new ApiError("simulation_unavailable", "down", { reason: "timeout" });
    };
    const error = await refusal(recheckSigned(deps, order, wire));
    expect(error.code).toBe("simulation_unavailable");
    expect(error.detail).toMatchObject({ reason: "timeout", sent: false });
    expect(store.get(order.id)?.state).toBe("failed");
    expect(chain.count("sendTransaction")).toBe(0);
  });

  it("leaves bytes the chain already processed to the settler, never failed", async () => {
    const { deps, order, wire, chain, store } = await claimed();
    const honest = chain.simulate;
    chain.simulate = (w, r) => ({ ...honest(w, r), err: { raw: '"AlreadyProcessed"' } });
    expect(await recheckSigned(deps, order, wire)).toEqual({ kind: "on_chain" });
    expect(store.get(order.id)).toMatchObject({ state: "submitting", failure: null });
  });

  it("keeps an order the settler settled from the chain while it simulated", async () => {
    const { deps, order, wire, chain, store, clock } = await claimed();
    chain.simulate = () => {
      store.update(order.id, (o) => applyEvent(o, { kind: "confirmed" }, clock.now()));
      throw new ApiError("simulation_unavailable", "down", { reason: "timeout" });
    };
    expect(await recheckSigned(deps, order, wire)).toEqual({ kind: "on_chain" });
    expect(store.get(order.id)).toMatchObject({ state: "landed", failure: null });
  });

  it("fails closed without the build context", async () => {
    const { deps, order, wire, chain, clock } = await claimed();
    const error = await refusal(
      recheckSigned({ ...deps, contexts: createContextBook({ clock }) }, order, wire),
    );
    expect(error.detail).toMatchObject({ reason: "context_missing", sent: false });
    expect(chain.count("simulateTransaction")).toBe(0);
  });
});
