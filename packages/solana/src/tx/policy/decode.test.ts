import {
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { addr } from "../../balance/test-helpers";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from "../../constants";
import type { Ix } from "../../types";
import { u64le } from "../builders";
import type { ResolvedTable } from "../compile";
import { reasonOf } from "../refuse";
import { built, compileFor, POOL, ROUTER_RULE, VAULT_A, VAULT_B, WALLET } from "../testing";
import { decodeMessage, is } from "./decode";

const RULES = [ROUTER_RULE];
const TABLE: ResolvedTable = {
  address: addr(80),
  addresses: [VAULT_A, VAULT_B, POOL],
  deactivated: false,
};

function reason(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return reasonOf(error);
  }
}

/** The token → token message with one extra instruction spliced in before the swap. */
async function withExtra(extra: Ix): Promise<Uint8Array> {
  const c = await built("token_token");
  const at = c.instructions.indexOf(c.input.parts.swap);
  const list = [...c.instructions.slice(0, at), extra, ...c.instructions.slice(at)];
  return compileFor(list, c.input.parts.swap);
}

const ix = (
  programAddress: Ix["programAddress"],
  data: number[],
  accounts: Ix["accounts"] = [],
) => ({
  programAddress,
  accounts,
  data: Uint8Array.from(data),
});

describe("decodeMessage: our own messages", () => {
  it.each([
    ["token_token", ["budget_limit", "budget_price", "ata_create"], []],
    [
      "sol_token",
      ["budget_limit", "budget_price", "ata_create", "ata_create", "sol_transfer", "sync_native"],
      ["close_account"],
    ],
    ["token_sol", ["budget_limit", "budget_price", "ata_create"], ["close_account"]],
  ] as const)("%s", async (kind, head, tidy) => {
    const c = await built(kind, [TABLE]);
    const decoded = decodeMessage(c.message, [TABLE], RULES);
    expect(decoded.instructions.map((d) => d.kind)).toEqual([
      ...head,
      "guard_write",
      "guard_write",
      "swap",
      "guard_assert",
      "guard_assert",
      "guard_close",
      "guard_close",
      ...tidy,
      "sol_transfer",
    ]);
    expect(decoded.header.signers).toBe(1);
    expect(decoded.keys[0]).toEqual({
      address: WALLET,
      static: true,
      signer: true,
      writable: true,
    });
    const swap = decoded.instructions.find((d) => d.kind === "swap");
    if (swap?.kind !== "swap") throw new Error("no swap");
    // Table-loaded vaults are marked loaded and never equal anything.
    const vault = swap.accounts.find((k) => k.address === VAULT_A);
    expect(vault).toEqual({ address: VAULT_A, static: false, signer: false, writable: true });
    expect(vault && is(vault, VAULT_A)).toBe(false);
    const limit = decoded.instructions[0];
    expect(limit).toEqual({ kind: "budget_limit", units: c.input.budget.limit });
  });

  it("reads values back", async () => {
    const c = await built("sol_token");
    const d = decodeMessage(c.message, [], RULES).instructions;
    const wrap = d[4];
    expect(wrap).toMatchObject({ kind: "sol_transfer", lamports: c.input.amount });
    const asserts = d.filter((x) => x.kind === "guard_assert");
    expect(asserts.map((a) => (a.kind === "guard_assert" ? a.value : null))).toEqual([
      c.input.floor,
      -c.input.amount,
    ]);
    expect(d[1]).toEqual({ kind: "budget_price", microLamportsPerCu: c.input.budget.price });
  });
});

describe("decodeMessage: refused instructions", () => {
  const W = { address: WALLET, role: "ws" as const };
  const A = { address: addr(90), role: "w" as const };
  const B = { address: addr(91), role: "w" as const };
  it.each([
    ["Token Approve", ix(TOKEN_PROGRAM, [4, ...u64le(1n)], [A, B, W])],
    ["Token SetAuthority", ix(TOKEN_PROGRAM, [6, 2, 0], [A, W])],
    ["Token Burn", ix(TOKEN_PROGRAM, [8, ...u64le(1n)], [A, B, W])],
    ["Token Transfer, short data", ix(TOKEN_PROGRAM, [3, 1, 2, 3], [A, B, W])],
    ["System Allocate", ix(SYSTEM_PROGRAM, [8, 0, 0, 0, ...u64le(10n)], [W])],
    ["System Assign", ix(SYSTEM_PROGRAM, [1, 0, 0, 0, ...new Array(32).fill(1)], [W])],
    [
      "ATA create (not idempotent)",
      ix(
        ATA_PROGRAM,
        [0],
        [W, A, W, B, { address: SYSTEM_PROGRAM, role: "r" }, { address: TOKEN_PROGRAM, role: "r" }],
      ),
    ],
    [
      "ATA create without the System program",
      ix(ATA_PROGRAM, [1], [W, A, W, B, B, { address: TOKEN_PROGRAM, role: "r" }]),
    ],
    ["budget limit, short data", ix(COMPUTE_BUDGET_PROGRAM, [2, 1, 0, 0])],
    ["budget price, long data", ix(COMPUTE_BUDGET_PROGRAM, [3, ...u64le(1n), 0])],
    ["budget heap frame", ix(COMPUTE_BUDGET_PROGRAM, [1, 0, 0, 1, 0])],
    ["transfer, short data", ix(SYSTEM_PROGRAM, [2, 0, 0, 0, ...u64le(1n).slice(0, 7)], [W, A])],
    ["transfer with a third account", ix(SYSTEM_PROGRAM, [2, 0, 0, 0, ...u64le(1n)], [W, A, B])],
    ["SyncNative with two accounts", ix(TOKEN_PROGRAM, [17], [A, B])],
    ["Lighthouse AssertAccountData", ix(LIGHTHOUSE_PROGRAM, [2, 0, 0], [A])],
    ["unknown program", ix(addr(92), [1, 2, 3], [W])],
  ])("%s", async (_name, extra) => {
    const message = await withExtra(extra);
    expect(reason(() => decodeMessage(message, [], RULES))).toMatch(
      /^(unknown_instruction|account_count)$/,
    );
  });

  it("a swap program not among the enabled rules is unknown", async () => {
    const c = await built("token_token");
    expect(reason(() => decodeMessage(c.message, [], []))).toBe("unknown_instruction");
  });
});

describe("decodeMessage: refused messages", () => {
  it("trailing bytes", async () => {
    const c = await built("token_token");
    const longer = Uint8Array.from([...c.message, 0]);
    expect(reason(() => decodeMessage(longer, [], RULES))).toBe("non_canonical");
  });

  it("truncated", async () => {
    const c = await built("token_token");
    expect(reason(() => decodeMessage(c.message.subarray(0, 40), [], RULES))).toBe("malformed");
  });

  it("a table we did not resolve, or an index past its end", async () => {
    const c = await built("token_token", [TABLE]);
    expect(reason(() => decodeMessage(c.message, [], RULES))).toBe("unknown_table");
    const short = { ...TABLE, addresses: [VAULT_A] };
    expect(reason(() => decodeMessage(c.message, [short], RULES))).toBe("table_index");
  });

  it("an account index or program index out of range", async () => {
    const c = await built("token_token");
    const m = getCompiledTransactionMessageDecoder().decode(c.message);
    if (m.version !== 0) throw new Error("not v0");
    const bad = (patch: (i: number) => object) =>
      Uint8Array.from(
        getCompiledTransactionMessageEncoder().encode({
          ...m,
          instructions: m.instructions.map((x, i) => (i === 0 ? { ...x, ...patch(i) } : x)),
        }),
      );
    expect(
      reason(() =>
        decodeMessage(
          bad(() => ({ programAddressIndex: 200 })),
          [],
          RULES,
        ),
      ),
    ).toBe("program_index");
    expect(
      reason(() =>
        decodeMessage(
          bad(() => ({ accountIndices: [200] })),
          [],
          RULES,
        ),
      ),
    ).toBe("account_index");
  });

  it("a header that claims more keys than there are", async () => {
    const c = await built("token_token");
    const m = getCompiledTransactionMessageDecoder().decode(c.message);
    const bytes = Uint8Array.from(
      getCompiledTransactionMessageEncoder().encode({
        ...m,
        header: { ...m.header, numReadonlyNonSignerAccounts: 250 },
      }),
    );
    expect(reason(() => decodeMessage(bytes, [], RULES))).toBe("header");
  });
});
