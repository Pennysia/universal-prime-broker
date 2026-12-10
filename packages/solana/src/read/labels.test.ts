import { address } from "@solana/kit";
import { base58Decode } from "@upb/core/model/base58";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { parseTransaction } from "../rpc/transactions";
import type { ParsedIx, ParsedTx } from "../types";
import { candidateAccounts, PLUMBING, PROGRAM_LABELS, shortId, venueOf } from "./labels";

const DIR = new URL("../rpc/fixtures/", import.meta.url);
function captured(name: string): ParsedTx {
  const a = loadFixture(DIR, name) as { result: { transaction: { signatures: string[] } } };
  return parseTransaction(a.result as never, a.result.transaction.signatures[0] ?? "");
}
const ix = (programId: ParsedIx["programId"]): ParsedIx => ({
  programId,
  accounts: [],
  parsed: null,
  data: "1",
  stackHeight: 1,
});
const JUPITER = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const ORCA = address("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");

describe("PROGRAM_LABELS", () => {
  it("is a table of valid, distinct program ids with a source each", () => {
    for (const [id, label] of PROGRAM_LABELS) {
      expect(base58Decode(id)?.length).toBe(32);
      expect(label.source).toMatch(/^https:\/\//);
      expect(PLUMBING.has(id)).toBe(false);
    }
    expect(new Set([...PROGRAM_LABELS.values()].map((l) => l.label)).size).toBe(
      PROGRAM_LABELS.size,
    );
  });
});

describe("venueOf", () => {
  it("prefers a router, top level or inner, over the venues it calls", () => {
    const unknown = addr(40);
    expect(
      venueOf({
        instructions: [ix(unknown)],
        inner: [{ index: 0, instructions: [ix(ORCA), ix(JUPITER)] }],
      }),
    ).toEqual({
      programs: [unknown, ORCA, JUPITER],
      label: "Jupiter",
    });
    expect(venueOf({ instructions: [ix(ORCA)], inner: [] }).label).toBe("Orca Whirlpools");
  });

  it("shows a program it does not know by its short id, and never names plumbing", () => {
    const unknown = addr(41);
    expect(venueOf({ instructions: [ix(unknown)], inner: [] }).label).toBe(shortId(unknown));
    expect(venueOf({ instructions: [], inner: [] })).toEqual({ programs: [], label: "unknown" });
  });

  it("labels the captured transactions", () => {
    expect(venueOf(captured("tx-jupiter-buy-v0.capture-2026-12-11.json")).label).toBe("Jupiter");
    const sell = venueOf(captured("tx-router-sell-v1.capture-2026-12-11.json"));
    expect(sell.label).toBe("Jupiter");
    expect(sell.programs[0]).toBe("6Vo3245eszAb5wuqEMw8mGdbfRUdKbHhDHP5LcaGuTAB");
  });
});

describe("candidateAccounts", () => {
  it("keeps pool-like keys and drops the wallet, its accounts, programs and sysvars", () => {
    const tx = captured("tx-jupiter-buy-v0.capture-2026-12-11.json");
    const keys = candidateAccounts(tx, tx.feePayer);
    expect(keys).not.toContain(tx.feePayer);
    expect(keys).not.toContain(JUPITER);
    expect(keys.some((k) => k.startsWith("Sysvar"))).toBe(false);
    for (const k of keys) expect(PLUMBING.has(k)).toBe(false);
    expect(keys.length).toBeGreaterThan(3);
    expect(keys.length).toBeLessThan(tx.balances.accountKeys.length);
  });
});
