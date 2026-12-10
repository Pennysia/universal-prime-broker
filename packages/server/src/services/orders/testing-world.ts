/**
 * Test-only chain state for order tests (imported only from *.test.ts). A "world" maps every
 * account to its state. `honestPost` applies what one of our composed transactions does (fee,
 * tip, rent, wrap, the router swap, the wSOL close) for any taker and pair, so a simulation, a
 * landed transaction and a receipt are all generated from the same two worlds and agree, as
 * they do on chain. Tests edit the post world to model a moved market or an attack.
 */
import { priorityLamports } from "@upb/core/fees";
import type { UnixMs } from "@upb/core/model/amount";
import { lamports, microLamportsPerCu, type Raw, type Wallet } from "@upb/core/model/amount";
import { ixToParsed } from "@upb/solana/balance/known-ix";
import { SENDER_TIP_ACCOUNTS, TOKEN_2022_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import type { Leg, OrderAccounts } from "@upb/solana/tx/compose";
import { type DecodedMessage, decodeMessage } from "@upb/solana/tx/policy/decode";
import { systemAccount, tokenAccount } from "@upb/solana/tx/testing";
import {
  addLamports,
  closeTo,
  editToken,
  SPL_RENT,
  setToken,
  T22_RENT,
  type World,
} from "@upb/solana/tx/testing-sim";
import { decodeTokenAccount } from "@upb/solana/tx/token-account";
import type {
  AccountInfo,
  Address,
  Ix,
  ParsedTx,
  SimResult,
  TokenBalance,
} from "@upb/solana/types";
import { POOL, ROUTER_RULE, VAULT_A, VAULT_B } from "./testing";

export type { World };

export const BASE_FEE = 5_000n;
export const WALLET_LAMPORTS = 10_000_000_000n;
export const DELIVERED = 149_600_000n;

const asAddress = (wallet: Wallet) => wallet as string as Address;

/** The taker with 10 SOL, its input holding `amount`, the pool's vaults, the tip accounts. */
export function preWorld(accounts: OrderAccounts, amount: Raw): World {
  const world: World = new Map();
  world.set(accounts.wallet, systemAccount(accounts.wallet, WALLET_LAMPORTS));
  for (const tip of SENDER_TIP_ACCOUNTS) world.set(tip, systemAccount(tip, 1_000_000_000n));
  const { sell, buy } = accounts;
  if (sell.mint !== WSOL_MINT) {
    const t22 = sell.program === TOKEN_2022_PROGRAM;
    world.set(
      accounts.input,
      tokenAccount(accounts.input, { mint: sell.mint, owner: accounts.wallet, amount, t22 }),
    );
  }
  for (const [vault, leg] of [
    [VAULT_A, sell],
    [VAULT_B, buy],
  ] as const) {
    const t22 = leg.program === TOKEN_2022_PROGRAM;
    world.set(vault, tokenAccount(vault, { mint: leg.mint, owner: POOL, amount: 10n ** 15n, t22 }));
  }
  return world;
}

/** The message inside a wire transaction, decoded as the policy decodes it. */
export function decodeWire(wire: Uint8Array): DecodedMessage {
  return decodeMessage(wire.subarray(65), [], [ROUTER_RULE]);
}

/** The fee (base + priority) and the tip a composed message pays. */
export function chargesOf(decoded: DecodedMessage): { fee: bigint; tip: bigint; tipTo: Address } {
  let limit = 0;
  let price = 0n;
  let tip = 0n;
  let tipTo = SENDER_TIP_ACCOUNTS[0] as Address;
  for (const ix of decoded.instructions) {
    if (ix.kind === "budget_limit") limit = ix.units;
    if (ix.kind === "budget_price") price = ix.microLamportsPerCu;
    if (ix.kind === "sol_transfer" && SENDER_TIP_ACCOUNTS.includes(ix.to.address)) {
      tip = ix.lamports;
      tipTo = ix.to.address;
    }
  }
  return { fee: BASE_FEE + priorityLamports(limit, microLamportsPerCu(price)), tip, tipTo };
}

const rentOf = (leg: Leg) => (leg.program === TOKEN_2022_PROGRAM ? T22_RENT : SPL_RENT);

/** What the composed transaction does to `pre`: takes `amount`, delivers `delivered`. */
export function honestPost(
  pre: World,
  accounts: OrderAccounts,
  amount: Raw,
  charges: { fee: bigint; tip: bigint; tipTo: Address },
  delivered: bigint = DELIVERED,
): World {
  const post: World = new Map(pre);
  const { wallet, input, output, wsol, sell, buy } = accounts;
  addLamports(post, wallet, -charges.fee - charges.tip);
  if (charges.tip > 0n) addLamports(post, charges.tipTo, charges.tip);
  const t22 = buy.program === TOKEN_2022_PROGRAM;
  if (buy.mint !== WSOL_MINT && post.get(output) == null) addLamports(post, wallet, -rentOf(buy));
  if (wsol !== null) {
    addLamports(post, wallet, -SPL_RENT);
    setToken(
      post,
      wsol,
      { mint: WSOL_MINT, owner: wallet, amount: 0n, native: SPL_RENT },
      SPL_RENT,
    );
  }
  if (sell.mint === WSOL_MINT && wsol !== null) {
    addLamports(post, wallet, -amount);
    addLamports(post, wsol, amount);
    editToken(post, wsol, (s) => ({ ...s, amount }));
  }
  editToken(post, input, (s) => ({ ...s, amount: s.amount - amount }));
  if (sell.mint === WSOL_MINT) addLamports(post, input, -amount);
  editToken(post, VAULT_A, (s) => ({ ...s, amount: s.amount + amount }));
  editToken(post, VAULT_B, (s) => ({ ...s, amount: s.amount - delivered }));
  if (buy.mint === WSOL_MINT) {
    editToken(post, output, (s) => ({ ...s, amount: s.amount + delivered }));
    addLamports(post, output, delivered);
  } else {
    const was = decodeTokenAccount(post.get(output) ?? null)?.amount ?? 0n;
    setToken(post, output, { mint: buy.mint, owner: wallet, amount: was + delivered, t22 });
  }
  if (wsol !== null) closeTo(post, wsol, wallet);
  return post;
}

function tokenRows(world: World, keys: readonly Address[], decimals: number): TokenBalance[] {
  return keys.flatMap((key, accountIndex): TokenBalance[] => {
    const state = decodeTokenAccount(world.get(key) ?? null);
    if (state === null) return [];
    const d = state.mint === WSOL_MINT ? 9 : decimals;
    return [
      {
        accountIndex,
        mint: state.mint,
        owner: state.owner,
        programId: state.program,
        amount: state.amount,
        decimals: d,
      },
    ];
  });
}

/** Balances of the two worlds over `keys`, as a simulation or a landed transaction reports. */
export function snapshotOf(pre: World, post: World, keys: readonly Address[], fee: bigint) {
  const lamportList = (world: World) => keys.map((k) => lamports(world.get(k)?.lamports ?? 0n));
  return {
    accountKeys: [...keys],
    preLamports: lamportList(pre),
    postLamports: lamportList(post),
    preTokens: tokenRows(pre, keys, 6),
    postTokens: tokenRows(post, keys, 6),
    fee: lamports(fee),
  };
}

/** The SimResult the node would return for the two worlds and the requested accounts. */
export function simResultOf(
  pre: World,
  post: World,
  wire: Uint8Array,
  requested: readonly Address[],
): SimResult {
  const decoded = decodeWire(wire);
  const keys = decoded.keys.map((k) => k.address);
  return {
    err: null,
    logs: [],
    unitsConsumed: 150_000n,
    balances: snapshotOf(pre, post, keys, chargesOf(decoded).fee),
    accounts: requested.map((a): AccountInfo | null => post.get(a) ?? null),
    inner: [],
  };
}

export { asAddress };

/** The landed transaction getTransaction would return for the two worlds. */
export function landedTxOf(input: {
  pre: World;
  post: World;
  wire: Uint8Array;
  instructions: readonly Ix[];
  signature: string;
  blockTime: UnixMs;
}): ParsedTx {
  const decoded = decodeWire(input.wire);
  const keys = decoded.keys.map((k) => k.address);
  const payer = keys[0];
  if (payer === undefined) throw new Error("landedTxOf: no fee payer");
  return {
    signature: input.signature,
    slot: 360_000_000n,
    blockTime: input.blockTime,
    version: 0,
    failed: false,
    feePayer: payer,
    signers: [payer],
    balances: snapshotOf(input.pre, input.post, keys, chargesOf(decoded).fee),
    instructions: input.instructions.map((ix) => ixToParsed(ix)),
    inner: [],
    logs: [],
  };
}

function shortvec(bytes: Uint8Array, at: number): [number, number] {
  let value = 0;
  for (let shift = 0, i = at; ; shift += 7, i += 1) {
    const byte = bytes[i] ?? 0;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return [value, i + 1];
  }
}

/** The top-level instructions of a wire v0 transaction (accounts by address, roles as read). */
export function instructionsOfWire(wire: Uint8Array): Ix[] {
  const message = wire.subarray(65);
  const decoded = decodeWire(wire);
  const keys = decoded.keys.map((k) => k.address);
  // 0x80, header (3), static keys, blockhash (32), then the instructions.
  let [count, at] = shortvec(message, 4);
  at += count * 32 + 32;
  [count, at] = shortvec(message, at);
  const out: Ix[] = [];
  for (let n = 0; n < count; n += 1) {
    const program = keys[message[at] ?? 0];
    let size: number;
    [size, at] = shortvec(message, at + 1);
    const indices = [...message.subarray(at, at + size)];
    [size, at] = shortvec(message, at + size);
    const data = message.slice(at, at + size);
    at += size;
    if (program === undefined) throw new Error("instructionsOfWire: bad program index");
    out.push({
      programAddress: program,
      accounts: indices.map((i) => {
        const key = decoded.keys[i];
        if (key === undefined) throw new Error("instructionsOfWire: bad account index");
        const role =
          `${key.writable ? "w" : "r"}${key.signer ? "s" : ""}` as Ix["accounts"][0]["role"];
        return { address: key.address, role };
      }),
      data,
    });
  }
  return out;
}
