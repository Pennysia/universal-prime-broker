import { fixedClock } from "@upb/testkit/clock";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { AmountUnsafeError, type JsonExact, UNSAFE_INTEGER } from "../json";
import type { RpcCaller } from "./batch";
import { testCaller as caller } from "./test-helpers";
import {
  AMOUNT_UNSAFE,
  fetchTransactions,
  getTransactions,
  parseTransaction,
} from "./transactions";

const DIR = new URL("./fixtures/", import.meta.url);
type Answer = { result: Record<string, unknown> & { transaction: { signatures: string[] } } };
const BUY = loadFixture(DIR, "tx-jupiter-buy-v0.capture-2026-12-11.json") as Answer;
const SELL = loadFixture(DIR, "tx-router-sell-v1.capture-2026-12-11.json") as Answer;
const sig = (a: Answer) => a.result.transaction.signatures[0] ?? "";

function testCaller(answers: Record<string, unknown>) {
  const rpc = fakeRpc({ getTransaction: ([signature]) => answers[signature as string] ?? null });
  const clock = fixedClock();
  return {
    rpc,
    caller: caller(rpc.fetch, { clock, timers: fakeTimers(clock), log: captureLog() }),
  };
}

describe("getTransactions", () => {
  it("parses a v0 Jupiter buy with table-loaded keys and no loadedAddresses", async () => {
    const { caller: c, rpc } = testCaller({ [sig(BUY)]: BUY.result });
    const [tx] = await getTransactions(c, [sig(BUY)]);
    if (!tx) throw new Error("expected a transaction");
    expect(tx.version).toBe(0);
    expect(tx.failed).toBe(false);
    expect(tx.signers).toEqual([tx.feePayer]);
    expect(tx.balances.accountKeys).toHaveLength(tx.balances.preLamports.length);
    const loaded = (
      BUY.result["transaction"] as unknown as { message: { accountKeys: { source: string }[] } }
    ).message.accountKeys.filter((k) => k.source === "lookupTable");
    expect(loaded.length).toBeGreaterThan(0);
    expect(tx.balances.fee).toBe(6393n);
    expect(tx.instructions.map((ix) => ix.parsed?.type ?? ix.programId)).toEqual([
      "ComputeBudget111111111111111111111111111111",
      "ComputeBudget111111111111111111111111111111",
      "createIdempotent",
      "transfer",
      "syncNative",
      "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
      "closeAccount",
    ]);
    expect(tx.inner.map((g) => g.index)).toEqual([2, 5]);
    expect(tx.balances.postTokens.every((b) => typeof b.amount === "bigint")).toBe(true);
    expect(rpc.calls[0]?.params[1]).toEqual({
      encoding: "jsonParsed",
      maxSupportedTransactionVersion: 1,
      commitment: "confirmed",
    });
  });

  it("parses a version 1 transaction", async () => {
    const { caller: c } = testCaller({ [sig(SELL)]: SELL.result });
    const [tx] = await getTransactions(c, [sig(SELL)]);
    expect(tx?.version).toBe(1);
    expect(tx?.instructions[1]?.data).toBeTypeOf("string");
    expect(tx?.instructions[1]?.accounts.length).toBeGreaterThan(0);
  });

  it("keeps order across a batch and returns null for a transaction the node lacks", async () => {
    const { caller: c, rpc } = testCaller({ [sig(BUY)]: BUY.result, [sig(SELL)]: SELL.result });
    const txs = await getTransactions(c, [sig(SELL), "missing", sig(BUY)]);
    expect(txs.map((t) => t?.signature ?? null)).toEqual([sig(SELL), null, sig(BUY)]);
    expect(rpc.calls).toHaveLength(3);
  });

  it("refuses an answer for another signature", async () => {
    const { caller: c } = testCaller({ other: BUY.result });
    await expect(getTransactions(c, ["other"])).rejects.toMatchObject({
      code: "upstream_unavailable",
      detail: { reason: "bad_response", field: "signature" },
    });
  });
});

describe("amounts that cannot be read exactly", () => {
  const unsafe = structuredClone(BUY.result) as Record<string, JsonExact>;
  (unsafe["meta"] as { preBalances: JsonExact[] }).preBalances[0] = UNSAFE_INTEGER as never;

  it("throw AmountUnsafeError from the parser", () => {
    expect(() => parseTransaction(unsafe, sig(BUY))).toThrow(AmountUnsafeError);
  });

  it("are marked per item by fetchTransactions and fail getTransactions", async () => {
    const stub: RpcCaller = {
      call: async () => null,
      batch: async (_method, list) => list.map(() => ({ ok: true, result: unsafe })),
      counters: () => ({ calls: 0, rateLimited: 0, errors: 0 }),
    };
    expect(await fetchTransactions(stub, [sig(BUY)])).toEqual([AMOUNT_UNSAFE]);
    await expect(getTransactions(stub, [sig(BUY)])).rejects.toMatchObject({
      detail: { reason: "amount_unsafe" },
    });
  });
});
