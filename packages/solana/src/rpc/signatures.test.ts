import { address } from "@solana/kit";
import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { getSignaturesForAddress, scanSignatures } from "./signatures";
import { testCaller as caller } from "./test-helpers";

function testCaller(fetch: Parameters<typeof caller>[0]) {
  const clock = fixedClock();
  return caller(fetch, { clock, timers: fakeTimers(clock), log: captureLog() });
}

const WALLET = address("4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE");
const T0 = 1_765_000_000; // seconds

/** Newest first: sig24 … sig0, one per minute; every fifth one failed. */
const HISTORY = Array.from({ length: 25 }, (_, i) => 24 - i).map((n) => ({
  signature: `sig${n}`,
  slot: 400_000_000 + n,
  blockTime: T0 + n * 60,
  err: n % 5 === 0 ? { InstructionError: [2, { Custom: 1 }] } : null,
  memo: null,
  confirmationStatus: "finalized",
}));

const pages = (c: ReturnType<typeof testCaller>) => (o: { limit: number; before?: string }) =>
  getSignaturesForAddress(c, WALLET, o);

function history() {
  return fakeRpc({
    getSignaturesForAddress: ([, config]) => {
      const { limit, before } = config as { limit: number; before?: string };
      const start = before === undefined ? 0 : HISTORY.findIndex((r) => r.signature === before) + 1;
      return HISTORY.slice(start, start + limit);
    },
  });
}

describe("getSignaturesForAddress", () => {
  it("reads one page with exact slots, ms times and failure flags", async () => {
    const rpc = history();
    const rows = await getSignaturesForAddress(testCaller(rpc.fetch), WALLET, { limit: 2 });
    expect(rows).toEqual([
      { signature: "sig24", slot: 400_000_024n, blockTime: (T0 + 24 * 60) * 1000, failed: false },
      { signature: "sig23", slot: 400_000_023n, blockTime: (T0 + 23 * 60) * 1000, failed: false },
    ]);
    expect(rpc.calls[0]?.params).toEqual([WALLET, { limit: 2, commitment: "confirmed" }]);
  });

  it("refuses a malformed row", async () => {
    const rpc = fakeRpc({ getSignaturesForAddress: () => [{ signature: 5, slot: 1 }] });
    await expect(
      getSignaturesForAddress(testCaller(rpc.fetch), WALLET, { limit: 1 }),
    ).rejects.toMatchObject({ code: "upstream_unavailable", detail: { reason: "bad_response" } });
  });
});

describe("scanSignatures", () => {
  it("pages with the before cursor, drops failed rows and stops at the cap", async () => {
    const rpc = history();
    const scan = await scanSignatures(pages(testCaller(rpc.fetch)), { cap: 10 });
    expect(scan.signatures.map((s) => s.signature)).toEqual([
      "sig24",
      "sig23",
      "sig22",
      "sig21",
      "sig19",
      "sig18",
      "sig17",
      "sig16",
      "sig14",
      "sig13",
    ]);
    expect(scan).toMatchObject({ scanned: 12, failed: 2, complete: false });
    expect(rpc.calls.map((c) => (c.params[1] as { before?: string }).before)).toEqual([
      undefined,
      "sig15",
    ]);
  });

  it("stops at the start of the window and marks the scan complete", async () => {
    const rpc = history();
    const scan = await scanSignatures(pages(testCaller(rpc.fetch)), {
      cap: 200,
      from: unixMs((T0 + 18 * 60) * 1000),
      to: unixMs((T0 + 22 * 60) * 1000),
    });
    expect(scan.signatures.map((s) => s.signature)).toEqual(["sig22", "sig21", "sig19", "sig18"]);
    expect(scan.complete).toBe(true);
    expect(rpc.calls).toHaveLength(1);
  });

  it("ends when the history ends and bounds pages", async () => {
    const all = await scanSignatures(pages(testCaller(history().fetch)), { cap: 200 });
    expect(all).toMatchObject({ scanned: 25, failed: 5, complete: true });
    expect(all.signatures).toHaveLength(20);
    const rpc = history();
    const bounded = await scanSignatures(pages(testCaller(rpc.fetch)), { cap: 3, maxPages: 1 });
    expect(bounded.signatures).toHaveLength(3);
    expect(rpc.calls).toHaveLength(1);
  });
});
