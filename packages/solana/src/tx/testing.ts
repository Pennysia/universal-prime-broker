/**
 * Test-only order fixtures for tx/ (imported only from *.test.ts): a test router with one
 * allowlisted discriminator, and compose inputs for token → token, SOL → token and
 * token → SOL. Addresses are deterministic and never real accounts.
 */
import { type Address, getAddressEncoder } from "@solana/kit";
import { lamports, type Mint, raw } from "@upb/core/model/amount";
import { addr, mintOf } from "../balance/test-helpers";
import {
  SENDER_TIP_ACCOUNTS,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "../constants";
import type { AccountInfo, Ix, SwapParts, SwapProgramRule } from "../types";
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

export interface TokenSpec {
  mint: Mint;
  owner: Address;
  amount: bigint;
  delegate?: Address;
  delegatedAmount?: bigint;
  closeAuthority?: Address;
  frozen?: boolean;
  /** Rent reserve of a native (wSOL) account. */
  native?: bigint;
  /** Token-2022: append the account-type byte (2) and an empty TLV. */
  t22?: boolean;
}

const encoder = getAddressEncoder();

/** The bytes of an initialized token account. */
export function tokenAccountData(spec: TokenSpec): Uint8Array {
  const data = new Uint8Array(spec.t22 ? 170 : 165);
  const view = new DataView(data.buffer);
  data.set(encoder.encode(spec.mint as string as Address), 0);
  data.set(encoder.encode(spec.owner), 32);
  view.setBigUint64(64, spec.amount, true);
  if (spec.delegate !== undefined) {
    view.setUint32(72, 1, true);
    data.set(encoder.encode(spec.delegate), 76);
  }
  data[108] = spec.frozen ? 2 : 1;
  if (spec.native !== undefined) {
    view.setUint32(109, 1, true);
    view.setBigUint64(113, spec.native, true);
  }
  view.setBigUint64(121, spec.delegatedAmount ?? 0n, true);
  if (spec.closeAuthority !== undefined) {
    view.setUint32(129, 1, true);
    data.set(encoder.encode(spec.closeAuthority), 133);
  }
  if (spec.t22) data[165] = 2;
  return data;
}

export function tokenAccount(address: Address, spec: TokenSpec, lamportsHeld = 2_039_280n) {
  const info: AccountInfo = {
    address,
    lamports: lamports(lamportsHeld),
    owner: spec.t22 ? TOKEN_2022_PROGRAM : TOKEN_PROGRAM,
    data: tokenAccountData(spec),
    executable: false,
    space: spec.t22 ? 170n : 165n,
  };
  return info;
}

export function systemAccount(address: Address, lamportsHeld: bigint, data = new Uint8Array()) {
  const info: AccountInfo = {
    address,
    lamports: lamports(lamportsHeld),
    owner: SYSTEM_PROGRAM,
    data,
    executable: false,
    space: BigInt(data.length),
  };
  return info;
}

/**
 * Pre-state of every writable account of a composed case: the wallet with 10 SOL, the input
 * holding the amount (wSOL accounts do not exist yet), the output not yet created, the pool
 * vaults owned by the pool, memories absent, the tip account a funded System account.
 */
export function preStateFor(
  c: Awaited<ReturnType<typeof composed>>,
): Map<Address, AccountInfo | null> {
  const { accounts } = c;
  const map = new Map<Address, AccountInfo | null>();
  for (const ix of c.instructions) {
    for (const a of ix.accounts) if (a.role.startsWith("w")) map.set(a.address, null);
  }
  map.set(WALLET, systemAccount(WALLET, 10_000_000_000n));
  map.set(TIP_ACCOUNT, systemAccount(TIP_ACCOUNT, 1_000_000_000n));
  if (accounts.sell.mint !== WSOL_MINT) {
    const t22 = accounts.sell.program === TOKEN_2022_PROGRAM;
    map.set(
      accounts.input,
      tokenAccount(accounts.input, {
        mint: accounts.sell.mint,
        owner: WALLET,
        amount: AMOUNT,
        t22,
      }),
    );
  }
  for (const [vault, leg] of [
    [VAULT_A, accounts.sell],
    [VAULT_B, accounts.buy],
  ] as const) {
    const t22 = leg.program === TOKEN_2022_PROGRAM;
    map.set(vault, tokenAccount(vault, { mint: leg.mint, owner: POOL, amount: 10n ** 15n, t22 }));
  }
  return map;
}
