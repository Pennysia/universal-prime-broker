import { describe, expect, it } from "vitest";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "../constants";
import type { Ix } from "../types";
import { deriveAta } from "./ata";
import { compose, orderAccounts } from "./compose";
import { deriveMemory, readAssertTokenDelta } from "./lighthouse";
import { reasonOf } from "./refuse";
import {
  AMOUNT,
  type Case,
  composed,
  composeInput,
  FLOOR,
  PUMP,
  ROUTER,
  SOL,
  TIP_ACCOUNT,
  USDC,
  WALLET,
} from "./testing";

/** A short name per instruction, from its program and first data byte. */
function label(ix: Ix): string {
  const tag = ix.data[0];
  switch (ix.programAddress) {
    case COMPUTE_BUDGET_PROGRAM:
      return tag === 2 ? "limit" : "price";
    case ATA_PROGRAM:
      return "ata";
    case SYSTEM_PROGRAM:
      return "transfer";
    case TOKEN_PROGRAM:
    case TOKEN_2022_PROGRAM:
      return tag === 17 ? "sync" : tag === 9 ? "close" : `token${tag}`;
    case LIGHTHOUSE_PROGRAM:
      return tag === 0 ? `write${ix.data[1]}` : tag === 4 ? "assert" : `free${ix.data[1]}`;
    case ROUTER:
      return "swap";
    default:
      return "?";
  }
}

const GUARDS = ["write0", "write1", "swap", "assert", "assert", "free1", "free0"];

describe("compose: sequence", () => {
  it.each([
    ["token_token", ["limit", "price", "ata", ...GUARDS, "transfer"]],
    [
      "sol_token",
      ["limit", "price", "ata", "ata", "transfer", "sync", ...GUARDS, "close", "transfer"],
    ],
    ["token_sol", ["limit", "price", "ata", ...GUARDS, "close", "transfer"]],
  ] as const)("%s", async (kind, expected) => {
    const { instructions } = await composed(kind);
    expect(instructions.map(label)).toEqual(expected);
  });

  it("drops the tip when Sender is off", async () => {
    const input = await composeInput("token_token");
    const { instructions } = await compose({ ...input, tip: null });
    expect(instructions.map(label).at(-1)).toBe("free0");
  });
});

describe("compose: accounts", () => {
  it.each(["token_token", "sol_token", "token_sol"] as const)("%s", async (kind: Case) => {
    const { instructions, accounts, input } = await composed(kind);
    const sellAta = await deriveAta(WALLET, input.sell.mint, input.sell.program);
    const buyAta = await deriveAta(WALLET, input.buy.mint, input.buy.program);
    const wsolAta = await deriveAta(WALLET, WSOL_MINT, TOKEN_PROGRAM);
    expect(accounts.input).toBe(sellAta);
    expect(accounts.output).toBe(buyAta);
    expect(accounts.wsol).toBe(kind === "token_token" ? null : wsolAta);
    const mem = await Promise.all([deriveMemory(WALLET, 0), deriveMemory(WALLET, 1)]);
    expect(accounts.memory).toEqual(mem);

    const byLabel = (name: string) => instructions.filter((ix) => label(ix) === name);
    // The output ATA (or wSOL ATA) is created first, payer = owner = wallet.
    const [firstAta] = byLabel("ata");
    expect(firstAta?.accounts.map((a) => a.address).slice(0, 3)).toEqual([WALLET, buyAta, WALLET]);
    // Guards: memory 0 on the input, memory 1 on the output.
    expect(byLabel("write0")[0]?.accounts[4]?.address).toBe(sellAta);
    expect(byLabel("write1")[0]?.accounts[4]?.address).toBe(buyAta);
    const [outAssert, inAssert] = byLabel("assert");
    expect(outAssert?.accounts.map((a) => a.address)).toEqual([mem[1].address, buyAta]);
    expect(inAssert?.accounts.map((a) => a.address)).toEqual([mem[0].address, sellAta]);
    expect(readAssertTokenDelta(outAssert?.data ?? new Uint8Array())).toBe(FLOOR);
    expect(readAssertTokenDelta(inAssert?.data ?? new Uint8Array())).toBe(-AMOUNT);
    // The swap is the provider's instruction, untouched.
    expect(byLabel("swap")).toEqual([input.parts.swap]);
    // The tip goes from the wallet to the Sender account.
    const tip = instructions.at(-1);
    expect(tip?.accounts.map((a) => a.address)).toEqual([WALLET, TIP_ACCOUNT]);
    if (kind !== "token_token") {
      expect(byLabel("close")[0]?.accounts.map((a) => a.address)).toEqual([
        wsolAta,
        WALLET,
        WALLET,
      ]);
    }
    if (kind === "sol_token") {
      // Wrap: transfer exactly the amount into the wSOL ATA, then sync it.
      const wrap = byLabel("transfer")[0];
      expect(wrap?.accounts.map((a) => a.address)).toEqual([WALLET, wsolAta]);
      expect(byLabel("sync")[0]?.accounts[0]?.address).toBe(wsolAta);
    }
  });
});

describe("compose: refusals", () => {
  const refused = async (patch: (i: Awaited<ReturnType<typeof composeInput>>) => void) => {
    const input = await composeInput("token_token");
    patch(input);
    return compose(input).then(
      () => null,
      (error: unknown) => reasonOf(error),
    );
  };

  it("provider minimum below the reviewed floor", async () => {
    expect(await refused((i) => Object.assign(i.parts, { providerMin: FLOOR - 1n }))).toBe(
      "provider_min_below_floor",
    );
  });

  it("swap reading from another account", async () => {
    expect(await refused((i) => Object.assign(i.parts, { sourceAccount: ROUTER }))).toBe(
      "source_account",
    );
  });

  it("swap delivering to another account", async () => {
    expect(await refused((i) => Object.assign(i.parts, { destinationAccount: ROUTER }))).toBe(
      "destination_account",
    );
  });

  it("zero floor or amount", async () => {
    expect(await refused((i) => Object.assign(i, { floor: 0n }))).toBe("floor");
    expect(await refused((i) => Object.assign(i, { amount: 0n }))).toBe("amount");
  });

  it("same mint, or a mint under another program", async () => {
    await expect(orderAccounts(WALLET, USDC, USDC)).rejects.toThrow();
    await expect(
      orderAccounts(WALLET, { ...SOL, program: TOKEN_2022_PROGRAM }, PUMP),
    ).rejects.toThrow();
    await expect(orderAccounts(WALLET, { ...USDC, program: ROUTER }, PUMP)).rejects.toThrow();
  });
});
