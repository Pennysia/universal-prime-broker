import { type Address, getCompiledTransactionMessageDecoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import type { AccountRole, Ix } from "../types";
import { type Compiled, compileV0, type ResolvedTable, staticPolicyKeys } from "./compile";
import { composed, POOL, ROUTER, TIP_ACCOUNT, VAULT_A, VAULT_B, WALLET } from "./testing";

const BLOCKHASH = addr(77);
const TABLE = addr(80);
const OTHER_TABLE = addr(81);

/** Decode with kit and rebuild every instruction's addresses and roles from the key list. */
function roundTrip(compiled: Compiled, tables: readonly ResolvedTable[]) {
  const m = getCompiledTransactionMessageDecoder().decode(compiled.message);
  if (m.version !== 0) throw new Error("not v0");
  const lookups = m.addressTableLookups ?? [];
  const resolve = (which: "writableIndexes" | "readonlyIndexes") =>
    lookups.flatMap((l) => {
      const table = tables.find((t) => t.address === l.lookupTableAddress);
      return l[which].map((i) => table?.addresses[i] ?? addr(0));
    });
  const keys = [...m.staticAccounts, ...resolve("writableIndexes"), ...resolve("readonlyIndexes")];
  const { numSignerAccounts: s, numReadonlySignerAccounts: rs } = m.header;
  const staticCount = m.staticAccounts.length;
  const writableLoaded = lookups.reduce((n, l) => n + l.writableIndexes.length, 0);
  const role = (i: number): AccountRole => {
    const signer = i < s;
    const writable = signer
      ? i < s - rs
      : i < staticCount
        ? i < staticCount - m.header.numReadonlyNonSignerAccounts
        : i < staticCount + writableLoaded;
    return `${writable ? "w" : "r"}${signer ? "s" : ""}` as AccountRole;
  };
  const instructions: Ix[] = m.instructions.map((ix) => ({
    programAddress: keys[ix.programAddressIndex] ?? addr(0),
    accounts: (ix.accountIndices ?? []).map((i) => ({
      address: keys[i] ?? addr(0),
      role: role(i),
    })),
    data: Uint8Array.from(ix.data ?? []),
  }));
  return { m, keys, instructions };
}

/** Roles as the runtime sees them: an account's role is the strongest it has anywhere. */
function merged(instructions: readonly Ix[]): Ix[] {
  const best = new Map<Address, { w: boolean; s: boolean }>();
  for (const ix of instructions) {
    for (const a of ix.accounts) {
      const was = best.get(a.address) ?? { w: false, s: false };
      best.set(a.address, { w: was.w || a.role.startsWith("w"), s: was.s || a.role.endsWith("s") });
    }
  }
  return instructions.map((ix) => ({
    ...ix,
    accounts: ix.accounts.map((a) => {
      const r = best.get(a.address) ?? { w: false, s: false };
      return { address: a.address, role: `${r.w ? "w" : "r"}${r.s ? "s" : ""}` as AccountRole };
    }),
  }));
}

async function compileCase(
  kind: "token_token" | "sol_token" | "token_sol",
  tables: ResolvedTable[],
) {
  const c = await composed(kind);
  const compiled = compileV0({
    payer: WALLET,
    instructions: c.instructions,
    blockhash: BLOCKHASH,
    tables,
    keepStatic: staticPolicyKeys(c.instructions, c.input.parts.swap),
  });
  return { c, compiled, decoded: roundTrip(compiled, tables) };
}

describe("compileV0: round trip", () => {
  it.each(["token_token", "sol_token", "token_sol"] as const)("%s, no tables", async (kind) => {
    const { c, compiled, decoded } = await compileCase(kind, []);
    expect(decoded.m.lifetimeToken).toBe(BLOCKHASH);
    expect(decoded.m.header.numSignerAccounts).toBe(1);
    expect(decoded.m.staticAccounts[0]).toBe(WALLET);
    expect(decoded.instructions).toEqual(merged(c.instructions));
    expect(compiled.loadedWritable).toEqual([]);
  });
});

describe("compileV0: key placement", () => {
  it("loads only swap-only accounts; every policy key stays static", async () => {
    const c = await composed("sol_token");
    const policy = [...staticPolicyKeys(c.instructions, c.input.parts.swap)];
    const table: ResolvedTable = {
      address: TABLE,
      // Policy keys first, so a careless compiler would pick them.
      addresses: [...policy, WALLET, ROUTER, VAULT_A, POOL, VAULT_B],
      deactivated: false,
    };
    const { compiled, decoded } = await compileCase("sol_token", [table]);
    expect(compiled.loadedWritable).toEqual([VAULT_A, VAULT_B]);
    expect(compiled.loadedReadonly).toEqual([POOL]);
    for (const key of [...policy, WALLET, ROUTER, TIP_ACCOUNT, c.accounts.input]) {
      expect(compiled.staticKeys).toContain(key);
    }
    for (const mem of c.accounts.memory) expect(compiled.staticKeys).toContain(mem.address);
    expect(decoded.instructions).toEqual(merged(c.instructions));
    expect(decoded.m.addressTableLookups).toEqual([
      {
        lookupTableAddress: TABLE,
        writableIndexes: [policy.length + 2, policy.length + 4],
        readonlyIndexes: [policy.length + 3],
      },
    ]);
  });

  it("uses tables in order and skips a deactivated one", async () => {
    const tables: ResolvedTable[] = [
      { address: OTHER_TABLE, addresses: [POOL, VAULT_A], deactivated: true },
      { address: TABLE, addresses: [VAULT_B], deactivated: false },
      { address: addr(82), addresses: [VAULT_A], deactivated: false },
    ];
    const { compiled, decoded } = await compileCase("token_token", tables);
    expect(compiled.loadedWritable).toEqual([VAULT_B, VAULT_A]);
    expect(compiled.staticKeys).toContain(POOL);
    expect(decoded.m.addressTableLookups?.map((l) => l.lookupTableAddress)).toEqual([
      TABLE,
      addr(82),
    ]);
  });

  it("orders static keys: payer, signers, writable, readonly", async () => {
    const { decoded } = await compileCase("token_token", []);
    const { numReadonlyNonSignerAccounts: ro } = decoded.m.header;
    const statics = decoded.m.staticAccounts;
    expect(statics[0]).toBe(WALLET);
    // Programs are readonly non-signers, at the end.
    expect(statics.slice(statics.length - ro)).toContain(ROUTER);
  });
});

describe("compileV0: limits", () => {
  it("refuses a transaction above 1,232 bytes", async () => {
    const c = await composed("token_token");
    const many = Array.from({ length: 30 }, (_, i) => ({
      address: addr(120 + i),
      role: "w" as const,
    }));
    const swap = { ...c.input.parts.swap, accounts: [...c.input.parts.swap.accounts, ...many] };
    const instructions = c.instructions.map((ix) => (ix === c.input.parts.swap ? swap : ix));
    const compile = () =>
      compileV0({
        payer: WALLET,
        instructions,
        blockhash: BLOCKHASH,
        tables: [],
        keepStatic: staticPolicyKeys(instructions, swap),
      });
    expect(compile).toThrow(/no longer available/);
    // The same accounts through a table fit.
    const table = { address: TABLE, addresses: many.map((m) => m.address), deactivated: false };
    const fits = compileV0({
      payer: WALLET,
      instructions,
      blockhash: BLOCKHASH,
      tables: [table],
      keepStatic: staticPolicyKeys(instructions, swap),
    });
    expect(fits.loadedWritable).toHaveLength(30);
    expect(fits.message.length + 65).toBeLessThanOrEqual(1232);
  });
});
