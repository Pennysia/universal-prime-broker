import { describe, expect, it } from "vitest";
import { addr } from "../../balance/test-helpers";
import { LIGHTHOUSE_PROGRAM, TOKEN_PROGRAM } from "../../constants";
import type { Ix } from "../../types";
import {
  closeAccount,
  createAtaIdempotent,
  setComputeUnitPrice,
  systemTransfer,
} from "../builders";
import { compileV0, type ResolvedTable, staticPolicyKeys } from "../compile";
import { assertTokenDelta, deriveMemory, memoryClose, memoryWrite } from "../lighthouse";
import { reasonOf } from "../refuse";
import {
  AMOUNT,
  ATTACKER,
  BLOCKHASH,
  type Case,
  composed,
  FLOOR,
  ROUTER_RULE,
  TIP_ACCOUNT,
  USDC,
  WALLET,
} from "../testing";
import { decodeMessage } from "./decode";
import { parseGrammar } from "./grammar";
import { checkValues, type PolicyContext } from "./values";

interface Options {
  mutate?: (list: Ix[], c: Awaited<ReturnType<typeof composed>>) => Ix[];
  tables?: ResolvedTable[];
  /** Keys a careless compiler let a table load. */
  unpin?: (c: Awaited<ReturnType<typeof composed>>) => string[];
  payer?: typeof WALLET;
  tip?: PolicyContext["tip"];
  /** Edit the compiled message bytes before decoding. */
  bytes?: (message: Uint8Array) => Uint8Array;
}

async function run(kind: Case, options: Options = {}) {
  const c = await composed(kind);
  const list = options.mutate ? options.mutate([...c.instructions], c) : c.instructions;
  const swap = list.find((ix) => ix.programAddress === c.input.parts.swap.programAddress);
  const keep = staticPolicyKeys(list, swap ?? c.input.parts.swap);
  for (const key of options.unpin?.(c) ?? []) keep.delete(key as typeof WALLET);
  const tables = options.tables ?? [];
  const message = compileV0({
    payer: options.payer ?? WALLET,
    instructions: list,
    blockhash: BLOCKHASH,
    tables,
    keepStatic: keep,
  }).message;
  const bytes = options.bytes ? options.bytes(message.slice()) : message;
  const decoded = decodeMessage(bytes, tables, [ROUTER_RULE]);
  const ctx: PolicyContext = {
    accounts: c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
    tip: options.tip ?? "required",
  };
  return checkValues(decoded, parseGrammar(decoded.instructions), ctx);
}

async function reason(kind: Case, options: Options): Promise<string | null> {
  return run(kind, options).then(
    () => null,
    (error: unknown) => reasonOf(error),
  );
}

/** Replace the instruction at `index` (negative counts from the end). */
const replaceAt = (index: number, by: Ix) => (list: Ix[]) => {
  const at = index < 0 ? list.length + index : index;
  return list.map((ix, i) => (i === at ? by : ix));
};
const indexOf = (list: Ix[], pick: (ix: Ix) => boolean) => list.findIndex(pick);
const isAssert = (ix: Ix) => ix.programAddress === LIGHTHOUSE_PROGRAM && ix.data[0] === 4;

describe("values: accepted", () => {
  it.each(["token_token", "sol_token", "token_sol"] as const)("%s", async (kind) => {
    const facts = await run(kind);
    expect(facts.tip).toEqual({ account: TIP_ACCOUNT, lamports: 5_000n });
    expect(facts.limit).toBe(260_000);
    expect(facts.priority).toBe(5_200n);
  });

  it("without a tip when Sender is off", async () => {
    const facts = await run("token_token", { tip: "off", mutate: (l) => l.slice(0, -1) });
    expect(facts.tip).toBeNull();
  });
});

describe("values: attack list, part 1", () => {
  it("a second signer in the swap", async () => {
    const mutate: Options["mutate"] = (list, c) =>
      list.map((ix) =>
        ix === c.input.parts.swap
          ? { ...ix, accounts: [...ix.accounts, { address: ATTACKER, role: "rs" }] }
          : ix,
      );
    expect(await reason("token_token", { mutate })).toBe("signers");
  });

  it("another fee payer", async () => {
    expect(await reason("token_token", { payer: ATTACKER })).toBe("signers");
  });

  it("the wallet as a read-only signer", async () => {
    // v0 message: version prefix, then numSigners, numReadonlySigners, numReadonlyNonSigners.
    const bytes = (m: Uint8Array) => {
      m[2] = 1;
      return m;
    };
    expect(await reason("token_token", { bytes })).toBe("signers");
  });

  type Pick = (c: Awaited<ReturnType<typeof composed>>) => typeof WALLET;
  it.each([
    ["output account", "token_token", (c) => c.accounts.output, "setup"],
    ["input account", "token_token", (c) => c.accounts.input, "guard_write"],
    ["wSOL account", "sol_token", (c) => c.accounts.wsol ?? WALLET, "setup"],
    ["memory PDA", "token_token", (c) => c.accounts.memory[1].address, "guard_write"],
    ["tip account", "token_token", () => TIP_ACCOUNT, "tip_account"],
  ] as [string, Case, Pick, string][])(
    "a policy key hidden in a lookup table: %s",
    async (_name, kind, pick, expected) => {
      const hidden = pick(await composed(kind));
      const tables = [{ address: addr(80), addresses: [hidden], deactivated: false }];
      expect(await reason(kind, { tables, unpin: () => [hidden] })).toBe(expected);
    },
  );

  it.each([
    ["above 10,000 lamports", systemTransfer(WALLET, TIP_ACCOUNT, 10_001n), "tip_amount"],
    ["below 5,000 lamports", systemTransfer(WALLET, TIP_ACCOUNT, 4_999n), "tip_amount"],
    ["to a non-tip account", systemTransfer(WALLET, ATTACKER, 5_000n), "tip_account"],
    ["from another account", systemTransfer(ATTACKER, TIP_ACCOUNT, 5_000n), "signers"],
  ])("tip %s", async (_name, tip, expected) => {
    expect(await reason("token_token", { mutate: replaceAt(-1, tip) })).toBe(expected);
  });

  it("tip missing when Sender is on, present when off", async () => {
    expect(await reason("token_token", { mutate: (l) => l.slice(0, -1) })).toBe("tip");
    expect(await reason("token_token", { tip: "off" })).toBe("tip");
  });

  it("priority fee above 0.001 SOL", async () => {
    const mutate = replaceAt(1, setComputeUnitPrice(3_846_154n)); // 260,000 CU → 1,000,001 lamports
    expect(await reason("token_token", { mutate })).toBe("priority_cap");
  });

  it("output guard below or above the reviewed floor", async () => {
    for (const value of [FLOOR - 1n, FLOOR + 1n, 0n]) {
      const mutate: Options["mutate"] = (list, c) =>
        replaceAt(
          indexOf(list, isAssert),
          assertTokenDelta(c.accounts.memory[1].address, c.accounts.output, value),
        )(list);
      expect(await reason("token_token", { mutate })).toBe("output_guard");
    }
  });

  it("input guard looser than −amount", async () => {
    const mutate: Options["mutate"] = (list, c) =>
      replaceAt(
        indexOf(list, isAssert) + 1,
        assertTokenDelta(c.accounts.memory[0].address, c.accounts.input, -AMOUNT - 1n),
      )(list);
    expect(await reason("token_token", { mutate })).toBe("input_guard");
  });

  it("output guard on another account", async () => {
    const mutate: Options["mutate"] = (list, c) =>
      replaceAt(
        indexOf(list, isAssert),
        assertTokenDelta(c.accounts.memory[1].address, c.accounts.input, FLOOR),
      )(list);
    expect(await reason("token_token", { mutate })).toBe("output_guard");
  });

  it("guard memory of another payer", async () => {
    const theirs = await deriveMemory(ATTACKER, 1);
    const mutate: Options["mutate"] = (list, c) =>
      replaceAt(
        indexOf(list, isAssert),
        assertTokenDelta(theirs.address, c.accounts.output, FLOOR),
      )(list);
    expect(await reason("token_token", { mutate })).toBe("output_guard");
  });

  it("a guard memory with another bump", async () => {
    const isWrite = (ix: Ix) => ix.programAddress === LIGHTHOUSE_PROGRAM && ix.data[0] === 0;
    const isClose = (ix: Ix) => ix.programAddress === LIGHTHOUSE_PROGRAM && ix.data[0] === 1;
    const write: Options["mutate"] = (list, c) => {
      const [mem0] = c.accounts.memory;
      const wrong = { ...mem0, bump: mem0.bump - 1 };
      return replaceAt(indexOf(list, isWrite), memoryWrite(WALLET, wrong, c.accounts.input))(list);
    };
    expect(await reason("token_token", { mutate: write })).toBe("guard_write");
    const close: Options["mutate"] = (list, c) => {
      const [, mem1] = c.accounts.memory;
      const wrong = { ...mem1, bump: mem1.bump - 1 };
      return replaceAt(indexOf(list, isClose), memoryClose(WALLET, wrong))(list);
    };
    expect(await reason("token_token", { mutate: close })).toBe("guard_close");
  });

  it("wrapping more than the amount", async () => {
    const mutate: Options["mutate"] = (list, c) =>
      replaceAt(4, systemTransfer(WALLET, c.accounts.wsol ?? WALLET, AMOUNT + 1n))(list);
    expect(await reason("sol_token", { mutate })).toBe("wrap");
  });

  it("closing the wSOL account to someone else", async () => {
    const mutate: Options["mutate"] = (list, c) =>
      replaceAt(-2, closeAccount(c.accounts.wsol ?? WALLET, ATTACKER, WALLET))(list);
    expect(await reason("token_sol", { mutate })).toBe("tidy");
  });

  it("closing a wSOL account when no SOL is involved", async () => {
    const mutate: Options["mutate"] = (list, c) => [
      ...list.slice(0, -1),
      closeAccount(c.accounts.input, WALLET, WALLET),
      ...list.slice(-1),
    ];
    expect(await reason("token_token", { mutate })).toBe("tidy");
  });

  it("an ATA for another owner, payer or mint, or an extra ATA", async () => {
    const base = { payer: WALLET, owner: WALLET, mint: USDC.mint, tokenProgram: TOKEN_PROGRAM };
    const c = await composed("token_token");
    for (const patch of [{ owner: ATTACKER }, { payer: ATTACKER }, { mint: addr(12) }]) {
      const create = createAtaIdempotent({ ...base, ata: c.accounts.output, ...patch });
      const r = await reason("token_token", { mutate: replaceAt(2, create) });
      expect(r === "setup" || r === "signers").toBe(true);
    }
    const extra = createAtaIdempotent({ ...base, ata: addr(13) });
    const mutate = (list: Ix[]) => [...list.slice(0, 3), extra, ...list.slice(3)];
    expect(await reason("token_token", { mutate })).toBe("setup");
  });

  it("a System transfer to the attacker in setup", async () => {
    const mutate = (list: Ix[]) => [
      ...list.slice(0, 3),
      systemTransfer(WALLET, ATTACKER, 1n),
      ...list.slice(3),
    ];
    expect(await reason("token_token", { mutate })).toBe("setup");
  });
});
