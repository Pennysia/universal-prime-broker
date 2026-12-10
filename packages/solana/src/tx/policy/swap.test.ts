import type { Address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { addr } from "../../balance/test-helpers";
import type { AccountInfo, Ix, SwapProgramRule } from "../../types";
import { deriveAta } from "../ata";
import type { ResolvedTable } from "../compile";
import { reasonOf } from "../refuse";
import {
  AMOUNT,
  type Case,
  compileFor,
  composed,
  FLOOR,
  POOL,
  PUMP,
  preStateFor,
  ROUTE_DISCRIMINATOR,
  ROUTER,
  ROUTER_RULE,
  tokenAccount,
  USDC,
  VAULT_A,
  WALLET,
} from "../testing";
import { checkPolicy, writableAccounts } from "./check";

interface Options {
  swap?: (swap: Ix) => Ix;
  rules?: SwapProgramRule[];
  preState?: (map: Map<Address, AccountInfo | null>) => void;
  tables?: ResolvedTable[];
}

async function run(kind: Case, options: Options = {}) {
  const c = await composed(kind);
  const swap = options.swap ? options.swap(c.input.parts.swap) : c.input.parts.swap;
  const list = c.instructions.map((ix) => (ix === c.input.parts.swap ? swap : ix));
  const preState = preStateFor(c);
  for (const address of writableAccounts([swap])) {
    if (!preState.has(address)) preState.set(address, null);
  }
  options.preState?.(preState);
  return checkPolicy({
    message: compileFor(list, swap, options.tables ?? []),
    tables: options.tables ?? [],
    rules: options.rules ?? [ROUTER_RULE],
    preState,
    accounts: c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
    tip: "required",
  });
}

async function reason(kind: Case, options: Options): Promise<string | null> {
  return run(kind, options).then(
    () => null,
    (error: unknown) => reasonOf(error),
  );
}

const withData = (data: number[]) => (swap: Ix) => ({ ...swap, data: Uint8Array.from(data) });
const withAccount =
  (address: Address, role: "w" | "r" = "w") =>
  (swap: Ix) => ({
    ...swap,
    accounts: [...swap.accounts, { address, role }],
  });

describe("checkPolicy: accepted", () => {
  it.each(["token_token", "sol_token", "token_sol"] as const)("%s", async (kind) => {
    const info = await run(kind);
    expect(info.swap).toEqual({
      program: ROUTER,
      label: "Test router",
      discriminator: { name: "route", source: "test fixture" },
    });
    expect(info.writable[0]).toBe(WALLET);
    expect(info.writable).toContain(VAULT_A);
    expect(info.writable).not.toContain(POOL);
  });

  it("matches any of a program's discriminators", async () => {
    const rules = [
      {
        ...ROUTER_RULE,
        discriminators: [
          { bytes: Uint8Array.of(9, 9), name: "other", source: "test" },
          ...ROUTER_RULE.discriminators,
        ],
      },
    ];
    expect((await run("token_token", { rules })).swap.discriminator.name).toBe("route");
  });
});

describe("checkPolicy: swap rules", () => {
  it("a non-swap discriminator of an allowlisted program", async () => {
    const swap = withData([0xa1, 0xb2, 0xc3, 0xd4, 1, 2, 3, 5, 7]);
    expect(await reason("token_token", { swap })).toBe("swap_discriminator");
  });

  it("data shorter than the discriminator", async () => {
    const swap = withData([...ROUTE_DISCRIMINATOR].slice(0, 7));
    expect(await reason("token_token", { swap })).toBe("swap_discriminator");
  });

  it("a rule with an empty discriminator matches nothing", async () => {
    const rules = [
      { ...ROUTER_RULE, discriminators: [{ bytes: new Uint8Array(), name: "x", source: "t" }] },
    ];
    expect(await reason("token_token", { rules })).toBe("swap_discriminator");
  });

  it("an extra wallet-owned writable token account", async () => {
    const c = await composed("token_token");
    const other = await deriveAta(WALLET, addr(14), USDC.program);
    const preState = (map: Map<Address, AccountInfo | null>) =>
      map.set(other, tokenAccount(other, { mint: USDC.mint, owner: WALLET, amount: 1n }));
    expect(c.accounts.input).not.toBe(other);
    expect(await reason("token_token", { swap: withAccount(other), preState })).toBe(
      "extra_wallet_account",
    );
  });

  it("the same account hidden behind a lookup table", async () => {
    const other = addr(15);
    const preState = (map: Map<Address, AccountInfo | null>) =>
      map.set(
        other,
        tokenAccount(other, { mint: PUMP.mint, owner: WALLET, amount: 1n, t22: true }),
      );
    const tables = [{ address: addr(80), addresses: [other], deactivated: false }];
    expect(await reason("token_token", { swap: withAccount(other), preState, tables })).toBe(
      "extra_wallet_account",
    );
  });

  it("a wallet-owned account the swap only reads is allowed", async () => {
    const other = addr(16);
    const preState = (map: Map<Address, AccountInfo | null>) =>
      map.set(other, tokenAccount(other, { mint: USDC.mint, owner: WALLET, amount: 1n }));
    await expect(
      run("token_token", { swap: withAccount(other, "r"), preState }),
    ).resolves.toBeDefined();
  });

  it("a writable account with no pre-state", async () => {
    const other = addr(17);
    const preState = (map: Map<Address, AccountInfo | null>) => map.delete(other);
    expect(await reason("token_token", { swap: withAccount(other), preState })).toBe(
      "pre_state_missing",
    );
  });

  it("a guard memory in the swap", async () => {
    const c = await composed("token_token");
    const swap = withAccount(c.accounts.memory[1].address, "r");
    expect(await reason("token_token", { swap })).toBe("swap_touches_guard");
  });
});
