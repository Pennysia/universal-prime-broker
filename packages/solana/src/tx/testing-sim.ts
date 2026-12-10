/**
 * Test-only simulations of the composed cases (imported only from *.test.ts). A "world" maps
 * every account to its state; the honest post-world applies what the transaction does (fee,
 * tip, rent, wrap, the swap, the wSOL close), and attack tests edit it further. Balances and
 * the post-state of the requested accounts are both generated from the two worlds, so they
 * always agree, as they do in a real simulation.
 */
import type { Address } from "@solana/kit";
import { lamports, raw } from "@upb/core/model/amount";
import { TOKEN_2022_PROGRAM, WSOL_MINT } from "../constants";
import type { AccountInfo, SimResult, TokenBalance } from "../types";
import { checkPolicy, type TxInfo } from "./policy/check";
import {
  AMOUNT,
  type Case,
  compileFor,
  composed,
  FLOOR,
  POOL,
  preStateFor,
  ROUTER_RULE,
  systemAccount,
  TIP_ACCOUNT,
  TIP_LAMPORTS,
  type TokenSpec,
  tokenAccount,
  VAULT_A,
  VAULT_B,
  WALLET,
} from "./testing";
import { decodeTokenAccount } from "./token-account";

export type World = Map<Address, AccountInfo | null>;

export const DELIVERED = raw(149_000_000n);
export const BASE_FEE = 5_000n;
export const SPL_RENT = 2_039_280n;
export const T22_RENT = 2_074_080n;

const lamportsOf = (world: World, a: Address) => world.get(a)?.lamports ?? 0n;

/** Set `a` to a token account (keeping or replacing its lamports). */
export function setToken(world: World, a: Address, spec: TokenSpec, held?: bigint): void {
  const rent = spec.t22 ? T22_RENT : SPL_RENT;
  world.set(a, tokenAccount(a, spec, held ?? (lamportsOf(world, a) || rent)));
}

export function addLamports(world: World, a: Address, delta: bigint): void {
  const was = world.get(a) ?? systemAccount(a, 0n);
  world.set(a, { ...was, lamports: lamports(was.lamports + delta) });
}

export function editToken(world: World, a: Address, edit: (s: TokenSpec) => TokenSpec): void {
  const info = world.get(a) ?? null;
  const state = decodeTokenAccount(info);
  if (info === null || state === null) throw new Error(`not a token account: ${a}`);
  const spec: TokenSpec = {
    mint: state.mint,
    owner: state.owner,
    amount: state.amount,
    ...(state.delegate === null ? {} : { delegate: state.delegate }),
    delegatedAmount: state.delegatedAmount,
    ...(state.closeAuthority === null ? {} : { closeAuthority: state.closeAuthority }),
    frozen: state.frozen,
    ...(state.nativeReserve === null ? {} : { native: state.nativeReserve }),
    t22: state.program === TOKEN_2022_PROGRAM,
  };
  world.set(a, tokenAccount(a, edit(spec), info.lamports));
}

export function closeTo(world: World, a: Address, destination: Address): void {
  addLamports(world, destination, lamportsOf(world, a));
  world.set(a, systemAccount(a, 0n));
}

export interface Simulated {
  c: Awaited<ReturnType<typeof composed>>;
  info: TxInfo;
  pre: World;
  post: World;
  fee: bigint;
  /** Inner instructions the simulation reports (none for the honest swap). */
  inner?: SimResult["inner"];
}

/** The honest outcome of a case: the swap takes `amount` and delivers DELIVERED. */
export async function simulated(kind: Case): Promise<Simulated> {
  const c = await composed(kind);
  const pre = preStateFor(c);
  const message = compileFor(c.instructions, c.input.parts.swap);
  const info = checkPolicy({
    message,
    tables: [],
    rules: [ROUTER_RULE],
    preState: pre,
    accounts: c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
    tip: "required",
  });
  const fee = BASE_FEE + info.values.priority;
  const post: World = new Map(pre);
  const { input, output, wsol, sell, buy } = c.accounts;
  addLamports(post, WALLET, -fee - TIP_LAMPORTS);
  addLamports(post, TIP_ACCOUNT, TIP_LAMPORTS);
  const t22 = buy.program === TOKEN_2022_PROGRAM;
  if (buy.mint !== WSOL_MINT) addLamports(post, WALLET, -(t22 ? T22_RENT : SPL_RENT));
  if (wsol !== null) {
    addLamports(post, WALLET, -SPL_RENT);
    setToken(
      post,
      wsol,
      { mint: WSOL_MINT, owner: WALLET, amount: 0n, native: SPL_RENT },
      SPL_RENT,
    );
  }
  if (sell.mint === WSOL_MINT && wsol !== null) {
    addLamports(post, WALLET, -AMOUNT);
    addLamports(post, wsol, AMOUNT);
    editToken(post, wsol, (s) => ({ ...s, amount: AMOUNT }));
  }
  // The swap: input → vault A, vault B → output.
  editToken(post, input, (s) => ({ ...s, amount: s.amount - AMOUNT }));
  if (sell.mint === WSOL_MINT) addLamports(post, input, -AMOUNT);
  editToken(post, VAULT_A, (s) => ({ ...s, amount: s.amount + AMOUNT }));
  editToken(post, VAULT_B, (s) => ({ ...s, amount: s.amount - DELIVERED }));
  if (buy.mint === WSOL_MINT) {
    editToken(post, output, (s) => ({ ...s, amount: s.amount + DELIVERED }));
    addLamports(post, output, DELIVERED);
  } else {
    setToken(post, output, { mint: buy.mint, owner: WALLET, amount: DELIVERED, t22 });
  }
  if (wsol !== null) closeTo(post, wsol, WALLET);
  return { c, info, pre, post, fee };
}

function tokenRows(world: World, keys: readonly Address[]): TokenBalance[] {
  return keys.flatMap((key, accountIndex): TokenBalance[] => {
    const state = decodeTokenAccount(world.get(key) ?? null);
    if (state === null) return [];
    const row: TokenBalance = {
      accountIndex,
      mint: state.mint,
      owner: state.owner,
      programId: state.program,
      amount: state.amount,
      decimals: 6,
    };
    return [row];
  });
}

/** The SimResult the node would return for these two worlds. */
export function simResult(s: Simulated, edit: Partial<SimResult> = {}): SimResult {
  const keys = s.info.decoded.keys.map((k) => k.address);
  const lamportList = (world: World) =>
    keys.map((k) => lamports(world.get(k)?.lamports ?? (k === POOL ? 1n : 0n)));
  return {
    err: null,
    logs: [],
    unitsConsumed: 150_000n,
    balances: {
      accountKeys: keys,
      preLamports: lamportList(s.pre),
      postLamports: lamportList(s.post),
      preTokens: tokenRows(s.pre, keys),
      postTokens: tokenRows(s.post, keys),
      fee: lamports(s.fee),
    },
    accounts: s.info.writable.map((a) => s.post.get(a) ?? null),
    inner: s.inner ?? [],
    ...edit,
  };
}
