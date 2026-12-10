/**
 * Test-only order fixtures for tx/ (imported only from *.test.ts): a test router with one
 * allowlisted discriminator, and compose inputs for token → token, SOL → token and
 * token → SOL. Addresses are deterministic and never real accounts.
 */
import type { Address } from "@solana/kit";
import { lamports, raw } from "@upb/core/model/amount";
import { addr, mintOf } from "../balance/test-helpers";
import { SENDER_TIP_ACCOUNTS, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, WSOL_MINT } from "../constants";
import type { Ix, SwapParts, SwapProgramRule } from "../types";
import { deriveAta } from "./ata";
import { compileV0, type ResolvedTable, staticPolicyKeys } from "./compile";
import { type Composed, type ComposeInput, compose, type Leg } from "./compose";
import { computeBudget } from "./compute";

export const WALLET = addr(1);
export const ROUTER = addr(50);
export const POOL = addr(51);
export const VAULT_A = addr(52);
export const VAULT_B = addr(53);
export const ATTACKER = addr(66);
export const TIP_ACCOUNT: Address = SENDER_TIP_ACCOUNTS[3] ?? addr(99);

export const USDC: Leg = { mint: mintOf(10), program: TOKEN_PROGRAM };
export const PUMP: Leg = { mint: mintOf(11), program: TOKEN_2022_PROGRAM };
export const SOL: Leg = { mint: WSOL_MINT, program: TOKEN_PROGRAM };

export const ROUTE_DISCRIMINATOR = Uint8Array.of(0xa1, 0xb2, 0xc3, 0xd4, 1, 2, 3, 4);
export const ROUTER_RULE: SwapProgramRule = {
  program: ROUTER,
  label: "Test router",
  discriminators: [{ bytes: ROUTE_DISCRIMINATOR, name: "route", source: "test fixture" }],
};

export const AMOUNT = raw(2_000_000_000n);
export const QUOTED_OUT = raw(150_000_000n);
export const FLOOR = raw(148_500_000n);
export const TIP_LAMPORTS = lamports(5_000n);

export type Case = "token_token" | "sol_token" | "token_sol";

export const CASES: Record<Case, { sell: Leg; buy: Leg }> = {
  token_token: { sell: USDC, buy: PUMP },
  sol_token: { sell: SOL, buy: USDC },
  token_sol: { sell: PUMP, buy: SOL },
};

/** A router swap: wallet (signer), input, output, two vaults, the pool, then route args. */
export function swapIx(input: Address, output: Address, extra: Ix["accounts"] = []): Ix {
  return {
    programAddress: ROUTER,
    accounts: [
      { address: WALLET, role: "ws" },
      { address: input, role: "w" },
      { address: output, role: "w" },
      { address: VAULT_A, role: "w" },
      { address: VAULT_B, role: "w" },
      { address: POOL, role: "r" },
      ...extra,
    ],
    data: Uint8Array.from([...ROUTE_DISCRIMINATOR, 7, 7, 7]),
  };
}

export async function composeInput(kind: Case): Promise<ComposeInput> {
  const { sell, buy } = CASES[kind];
  const [input, output] = await Promise.all([
    deriveAta(WALLET, sell.mint, sell.program),
    deriveAta(WALLET, buy.mint, buy.program),
  ]);
  const parts: SwapParts = {
    swap: swapIx(input, output),
    lookupTables: [],
    quotedOut: QUOTED_OUT,
    providerMin: FLOOR,
    cuHint: 200_000,
    sourceAccount: input,
    destinationAccount: output,
  };
  return {
    wallet: WALLET,
    sell,
    buy,
    amount: AMOUNT,
    floor: FLOOR,
    parts,
    budget: computeBudget(parts.cuHint, [10_000n, 20_000n, 30_000n]),
    tip: { account: TIP_ACCOUNT, lamports: TIP_LAMPORTS },
  };
}

export async function composed(kind: Case): Promise<Composed & { input: ComposeInput }> {
  const input = await composeInput(kind);
  return { ...(await compose(input)), input };
}

export const BLOCKHASH = addr(77);

/** Compile instructions as the build would: our wallet as payer, policy keys kept static. */
export function compileFor(
  instructions: readonly Ix[],
  swap: Ix,
  tables: readonly ResolvedTable[] = [],
): Uint8Array {
  return compileV0({
    payer: WALLET,
    instructions,
    blockhash: BLOCKHASH,
    tables,
    keepStatic: staticPolicyKeys(instructions, swap),
  }).message;
}

/** A composed case and its message bytes. */
export async function built(kind: Case, tables: readonly ResolvedTable[] = []) {
  const c = await composed(kind);
  return { ...c, message: compileFor(c.instructions, c.input.parts.swap, tables) };
}
