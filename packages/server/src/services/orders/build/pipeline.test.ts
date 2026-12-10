import { raw } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { addr } from "@upb/solana/balance/test-helpers";
import { SENDER_TIP_ACCOUNTS } from "@upb/solana/constants";
import type { Leg } from "@upb/solana/tx/compose";
import { unsignedTransaction } from "@upb/solana/tx/serialize";
import type { SwapParts } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import type { PrioritySample } from "../../../apis";
import { AMOUNT, FLOOR, ROUTER_RULE, routerParts, SOL_LEG, USDC_LEG } from "../testing";
import { type FakeChain, fakeChain } from "../testing-chain";
import { asAddress } from "../testing-world";
import { type PipelineDeps, prepare } from "./pipeline";

const TAKER = testKeypair().wallet;

async function setup(
  options: { sell?: Leg; buy?: Leg; senderOn?: boolean; parts?: Partial<SwapParts> } = {},
) {
  const sell = options.sell ?? SOL_LEG;
  const buy = options.buy ?? USDC_LEG;
  const chain = await fakeChain({ wallet: asAddress(TAKER), sell, buy, amount: AMOUNT });
  const clock = fixedClock();
  const samples: PrioritySample[] = [];
  const deps: PipelineDeps = {
    rpc: chain,
    clock,
    random: (n) => new Uint8Array(n).fill(3),
    senderOn: options.senderOn ?? true,
    rent: (size) => chain.getMinimumBalanceForRentExemption(size),
    onSample: (s) => samples.push(s),
  };
  const parts = await routerParts(TAKER, sell, buy, options.parts);
  const input = {
    taker: TAKER,
    sell,
    buy,
    amount: AMOUNT,
    floor: FLOOR,
    parts,
    rules: [ROUTER_RULE],
  };
  return { chain, clock, deps, input, samples };
}

const counts = (chain: FakeChain) =>
  Object.fromEntries(
    [
      "getLatestBlockhash",
      "getMultipleAccounts",
      "getRecentPrioritizationFees",
      "getMinimumBalanceForRentExemption",
      "simulateTransaction",
      "sendTransaction",
    ].map((m) => [m, chain.count(m)]),
  );

async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (thrown) {
    if (thrown instanceof ApiError) return { code: thrown.code, reason: thrown.detail?.["reason"] };
    throw thrown;
  }
  throw new Error("expected a refusal");
}

describe("prepare", () => {
  it("reads once in one batch, then simulates the final bytes exactly once", async () => {
    const { chain, deps, input } = await setup();
    const prepared = await prepare(deps, input);
    expect(counts(chain)).toEqual({
      getLatestBlockhash: 1,
      getMultipleAccounts: 1,
      getRecentPrioritizationFees: 1,
      getMinimumBalanceForRentExemption: 1,
      simulateTransaction: 1,
      sendTransaction: 0,
    });
    const sim = chain.calls.find((c) => c.method === "simulateTransaction");
    expect(sim?.args[0]).toEqual(unsignedTransaction(prepared.message));
    expect(sim?.args[1]).toEqual(prepared.info.writable);
    expect(prepared.blockhash.lastValidBlockHeight).toBeGreaterThan(0n);
    expect(prepared.outputRent).toBe(2_039_280n);
    for (const address of prepared.info.writable) expect(prepared.preState.has(address)).toBe(true);
  });

  it("prices compute at the sample's median and reports the sample", async () => {
    const { deps, input, samples, clock } = await setup();
    const prepared = await prepare(deps, input);
    expect(prepared.budget.price).toBe(20_000n);
    expect(prepared.budget.limit).toBe(260_000);
    expect(samples).toEqual([{ microLamportsPerCu: 20_000n, at: clock.now() }]);
  });

  it("asks fees for the swap's writable accounts only", async () => {
    const { chain, deps, input } = await setup();
    await prepare(deps, input);
    const asked = chain.calls.find((c) => c.method === "getRecentPrioritizationFees")?.args[0];
    expect(asked).toEqual(
      input.parts.swap.accounts.filter((a) => a.role.startsWith("w")).map((a) => a.address),
    );
  });

  it("tips a published Sender account chosen at random, or nothing when Sender is off", async () => {
    const on = await setup();
    const tipped = await prepare(on.deps, on.input);
    expect(tipped.tip).toEqual({ account: SENDER_TIP_ACCOUNTS[3], lamports: 5_000n });
    expect(tipped.info.values.tip?.account).toBe(SENDER_TIP_ACCOUNTS[3]);
    const off = await setup({ senderOn: false });
    const plain = await prepare(off.deps, off.input);
    expect(plain.tip).toBeNull();
    expect(plain.info.values.tip).toBeNull();
  });

  it("builds a token → SOL order through the wSOL account", async () => {
    const { deps, input } = await setup({ sell: USDC_LEG, buy: SOL_LEG });
    const prepared = await prepare(deps, input);
    expect(prepared.composed.accounts.wsol).toBe(prepared.composed.accounts.output);
  });

  it("refuses a lookup table the chain does not have, before simulating", async () => {
    const { chain, deps, input } = await setup({ parts: { lookupTables: [addr(90)] } });
    expect(await refusal(prepare(deps, input))).toEqual({
      code: "offer_unavailable",
      reason: "lookup_table",
    });
    expect(chain.count("simulateTransaction")).toBe(0);
  });

  it("refuses parts that spend from another account, before reading anything", async () => {
    const { chain, deps, input } = await setup({ parts: { sourceAccount: addr(66) } });
    expect(await refusal(prepare(deps, input))).toEqual({
      code: "policy_refused",
      reason: "source_account",
    });
    expect(chain.calls).toEqual([]);
  });

  it("refuses a swap outside the provider's rules", async () => {
    const { chain, deps, input } = await setup();
    const result = await refusal(prepare(deps, { ...input, rules: [] }));
    expect(result.code).toBe("policy_refused");
    expect(chain.count("simulateTransaction")).toBe(0);
  });

  it("passes a failed simulation on as simulation_failed after one simulation", async () => {
    const { chain, deps, input } = await setup();
    const honest = chain.simulate;
    chain.simulate = (wire, requested) => ({
      ...honest(wire, requested),
      err: { instructionIndex: 7, custom: 6001, raw: "x" },
    });
    expect(await refusal(prepare(deps, input))).toEqual({
      code: "simulation_failed",
      reason: "simulation_error",
    });
    expect(chain.count("simulateTransaction")).toBe(1);
  });

  it("keeps the reviewed floor in the output guard", async () => {
    const { deps, input } = await setup();
    const prepared = await prepare(deps, { ...input, floor: raw(FLOOR - 5n) });
    const asserts = prepared.info.decoded.instructions.filter((i) => i.kind === "guard_assert");
    expect(asserts.map((a) => (a.kind === "guard_assert" ? a.value : null))).toEqual([
      FLOOR - 5n,
      -AMOUNT,
    ]);
  });
});
