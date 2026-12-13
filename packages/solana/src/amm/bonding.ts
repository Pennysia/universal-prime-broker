/**
 * Bonding-curve & constant-product AMM decoders, exact bigint math, swap ix builders,
 * and SwapProgramRule allowlists for pump.fun, Meteora DAMM v1, DOOAR V2, MetaDAO, Omnipair.
 */
import { type Address, address } from "@solana/kit";
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { AccountRole, Ix, SwapProgramRule } from "../types";
import { quoteConstantProduct } from "./cpmm";
import {
  type AmmQuoteResult,
  acct,
  assertU64,
  BPS_DENOMINATOR,
  concatBytes,
  hasDiscriminator,
  readAddress,
  readU8,
  readU16Le,
  readU64Le,
  writeU64Le,
} from "./types";

export const PUMPFUN_PROGRAM: Address = address("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
export const METEORA_DAMM_V1_PROGRAM: Address = address(
  "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB",
);
export const METEORA_VAULT_PROGRAM: Address = address(
  "24Uqj9JCLxUeoC3hGfh5W3s9FM9uCHDS2SG3LYwBpyTi",
);
export const DOOAR_PROGRAM: Address = address("Dooar9JkhdZ7J3LHN3A7YCuoGRUggXhQaG4kijfLGU2j");
export const METADAO_AMM_PROGRAM: Address = address("AMMJdEiCCa8mdugg6JPF7gFirmmxisTfDJoSNSUi5zDJ");
export const OMNIPAIR_PROGRAM: Address = address("omnixgS8fnqHfCcTGKWj6JtKjzpJZ1Y5y9pyFkQDkYE");

const PUMPFUN_CURVE_DISC = [23, 183, 248, 55, 96, 216, 172, 96] as const;
const POOL_DISC = [241, 154, 109, 4, 17, 177, 109, 188] as const;
const METADAO_AMM_DISC = [143, 245, 200, 17, 74, 214, 196, 135] as const;
const OMNIPAIR_PAIR_DISC = [85, 72, 49, 176, 182, 228, 141, 82] as const;
const PUMPFUN_BUY_DISC = Uint8Array.from([102, 6, 61, 18, 1, 218, 235, 234]);
const PUMPFUN_SELL_DISC = Uint8Array.from([51, 230, 133, 164, 1, 127, 131, 173]);
const ANCHOR_SWAP_DISC = Uint8Array.from([248, 198, 158, 145, 225, 117, 135, 200]);
const DOOAR_SWAP_TAG = Uint8Array.from([1]);

export const PUMPFUN_CURVE_MIN_SIZE = 49;
export const METEORA_DAMM_V1_MIN_SIZE = 362;
export const DOOAR_POOL_SIZE = 324;
export const METADAO_POOL_MIN_SIZE = 131;

type Split<S extends string> = S extends `${infer H},${infer T}` ? H | Split<T> : S;
type Addrs<S extends string> = Record<Split<S>, Address>;
type SwapAmt = { amountIn: bigint; minOut: bigint };

const pick = <S extends string>(obj: Addrs<S>, keys: S): Address[] =>
  keys.split(",").map((k) => obj[k as Split<S>]);

const packIx = (p: Address, addrs: readonly Address[], roles: string, data: Uint8Array): Ix => {
  const rs = roles.split(",") as AccountRole[];
  return { programAddress: p, accounts: addrs.map((a, i) => acct(a, rs[i] ?? "r")), data };
};

const swapData = (disc: Uint8Array, a: bigint, b: bigint) =>
  concatBytes(disc, writeU64Le(a), writeU64Le(b));

function readNamedAddrs<S extends string>(
  d: Uint8Array,
  keys: S,
  offs: readonly number[],
): Addrs<S> | null {
  const names = keys.split(",");
  const out: Record<string, Address> = {};
  for (let i = 0; i < names.length; i++) {
    const a = readAddress(d, offs[i] ?? -1);
    const k = names[i];
    if (!a || !k) return null;
    out[k] = a;
  }
  return out as Addrs<S>;
}

function readU64s<const N extends readonly number[]>(d: Uint8Array, offs: N) {
  const out: bigint[] = [];
  for (const o of offs) {
    const v = readU64Le(d, o);
    if (v === null) return null;
    out.push(v);
  }
  return out as unknown as { [K in keyof N]: bigint };
}

/** Decodes pump.fun `BondingCurve`; fails closed when `complete === true` or reserves `<= 0n`. */
export function decodePumpfunBondingCurve(d: Uint8Array) {
  if (d.length < PUMPFUN_CURVE_MIN_SIZE || !hasDiscriminator(d, PUMPFUN_CURVE_DISC)) return null;
  const v = readU64s(d, [8, 16, 24, 32, 40] as const);
  if (!v || readU8(d, 48) !== 0 || v[0] <= 0n || v[1] <= 0n || v[2] <= 0n) return null;
  return {
    virtualTokenReserves: v[0],
    virtualSolReserves: v[1],
    realTokenReserves: v[2],
    realSolReserves: v[3],
    tokenTotalSupply: v[4],
    complete: false as boolean,
  };
}
export type PumpfunBondingCurveState = NonNullable<ReturnType<typeof decodePumpfunBondingCurve>>;

/** Exact bigint constant-product quote on a pump.fun bonding curve (default 100 bps fee). */
export function quotePumpfunBondingCurve(p: {
  curve: PumpfunBondingCurveState;
  side: "buy" | "sell";
  amountIn: bigint;
  slippageBps: bigint;
  feeBps?: bigint;
}): AmmQuoteResult | null {
  if (p.curve.complete) return null;
  const buy = p.side === "buy";
  const q = quoteConstantProduct({
    amountIn: p.amountIn,
    reserveIn: buy ? p.curve.virtualSolReserves : p.curve.virtualTokenReserves,
    reserveOut: buy ? p.curve.virtualTokenReserves : p.curve.virtualSolReserves,
    feeNumerator: p.feeBps ?? 100n,
    feeDenominator: BPS_DENOMINATOR,
    slippageBps: p.slippageBps,
  });
  return q && q.amountOut <= (buy ? p.curve.realTokenReserves : p.curve.realSolReserves) ? q : null;
}

const PUMP_HEAD =
  "global,feeRecipient,mint,bondingCurve,associatedBondingCurve,associatedUser,user";
export function buildPumpfunSwapIx(
  p: Addrs<`${typeof PUMP_HEAD},creatorVault,eventAuthority`> & {
    side: "buy" | "sell";
    tokenProgram?: Address;
    amount: bigint;
    limitSol: bigint;
  },
): Ix {
  assertU64(p.amount, "pumpfun amount");
  assertU64(p.limitSol, "pumpfun limitSol", p.side === "sell");
  const tok = p.tokenProgram ?? TOKEN_PROGRAM;
  const buy = p.side === "buy";
  const mid = buy ? [tok, p.creatorVault] : [p.creatorVault, tok];
  const roles = buy ? "r,w,r,w,w,w,ws,r,r,w,r,r" : "r,w,r,w,w,w,ws,r,w,r,r,r";
  const disc = buy ? PUMPFUN_BUY_DISC : PUMPFUN_SELL_DISC;
  const addrs = [...pick(p, PUMP_HEAD), SYSTEM_PROGRAM, ...mid, p.eventAuthority, PUMPFUN_PROGRAM];
  return packIx(PUMPFUN_PROGRAM, addrs, roles, swapData(disc, p.amount, p.limitSol));
}

const DAMM_V1_POOL_KEYS =
  "tokenAMint,tokenBMint,aVault,bVault,aVaultLp,bVaultLp,protocolTokenAFee,protocolTokenBFee";
export function decodeMeteoraDammV1Pool(d: Uint8Array) {
  if (d.length < METEORA_DAMM_V1_MIN_SIZE || !hasDiscriminator(d, POOL_DISC)) return null;
  const a = readNamedAddrs(d, DAMM_V1_POOL_KEYS, [40, 72, 104, 136, 168, 200, 234, 266]);
  const f = readU64s(d, [330, 338] as const);
  const en = readU8(d, 233);
  if (!a || !f || (en !== 0 && en !== 1) || !f[1] || f[0] >= f[1]) return null;
  if (a.tokenAMint === a.tokenBMint) return null;
  return { ...a, tradeFeeNumerator: f[0], tradeFeeDenominator: f[1], enabled: en === 1 };
}
export type MeteoraDammV1PoolState = NonNullable<ReturnType<typeof decodeMeteoraDammV1Pool>>;

const DAMM_V1_IX =
  "pool,userSourceToken,userDestinationToken,aVault,bVault,aTokenVault,bTokenVault,aVaultLpMint,bVaultLpMint,aVaultLp,bVaultLp,protocolTokenFee,user";
export function buildMeteoraDammV1SwapIx(p: Addrs<typeof DAMM_V1_IX> & SwapAmt): Ix {
  assertU64(p.amountIn, "meteora-damm-v1 amountIn");
  assertU64(p.minOut, "meteora-damm-v1 minOut", true);
  const addrs = [...pick(p, DAMM_V1_IX), METEORA_VAULT_PROGRAM, TOKEN_PROGRAM];
  return packIx(
    METEORA_DAMM_V1_PROGRAM,
    addrs,
    "w,w,w,w,w,w,w,w,w,w,w,w,rs,r,r",
    swapData(ANCHOR_SWAP_DISC, p.amountIn, p.minOut),
  );
}

const DOOAR_POOL_KEYS = "tokenProgram,tokenA,tokenB,poolMint,mintA,mintB,feeAccount";
/** Decodes DOOAR V2 SPL Token-Swap V1 layout (324 bytes); fails closed on uninitialized pools. */
export function decodeDooarPool(d: Uint8Array) {
  if (d.length !== DOOAR_POOL_SIZE || readU8(d, 0) !== 1 || readU8(d, 1) !== 1) return null;
  const nonce = readU8(d, 2);
  const a = readNamedAddrs(d, DOOAR_POOL_KEYS, [3, 35, 67, 99, 131, 163, 195]);
  const f = readU64s(d, [227, 235] as const);
  if (nonce === null || !a || !f || !f[1] || f[0] >= f[1] || a.mintA === a.mintB) return null;
  return { isInitialized: true, nonce, ...a, tradeFeeNumerator: f[0], tradeFeeDenominator: f[1] };
}
export type DooarPoolState = NonNullable<ReturnType<typeof decodeDooarPool>>;

const DOOAR_IX =
  "pool,authority,user,userSource,vaultSource,vaultDestination,userDestination,poolMint,feeAccount";
export function buildDooarSwapIx(p: Addrs<typeof DOOAR_IX> & SwapAmt): Ix {
  assertU64(p.amountIn, "dooar amountIn");
  assertU64(p.minOut, "dooar minOut", true);
  return packIx(
    DOOAR_PROGRAM,
    [...pick(p, DOOAR_IX), TOKEN_PROGRAM],
    "r,r,rs,w,w,w,w,w,w,r",
    swapData(DOOAR_SWAP_TAG, p.amountIn, p.minOut),
  );
}

export function decodeMetaDaoPool(d: Uint8Array) {
  if (d.length < METADAO_POOL_MIN_SIZE || !hasDiscriminator(d, METADAO_AMM_DISC)) return null;
  const bump = readU8(d, 8);
  const a = readNamedAddrs(d, "lpMint,baseMint,quoteMint", [17, 49, 81]);
  const v = readU64s(d, [115, 123] as const);
  if (bump === null || !a || !v || !v[0] || !v[1] || a.baseMint === a.quoteMint) return null;
  return { bump, ...a, baseAmount: v[0], quoteAmount: v[1] };
}
export type MetaDaoPoolState = NonNullable<ReturnType<typeof decodeMetaDaoPool>>;

const METADAO_HEAD = "user,amm,userBaseAccount,userQuoteAccount,vaultBase,vaultQuote";
export function buildMetaDaoSwapIx(
  p: Addrs<`${typeof METADAO_HEAD},eventAuthority`> & SwapAmt & { side: "buy" | "sell" },
): Ix {
  assertU64(p.amountIn, "metadao amountIn");
  assertU64(p.minOut, "metadao minOut", true);
  const addrs = [...pick(p, METADAO_HEAD), TOKEN_PROGRAM, p.eventAuthority, METADAO_AMM_PROGRAM];
  const sideByte = Uint8Array.from([p.side === "buy" ? 0 : 1]);
  const data = concatBytes(
    ANCHOR_SWAP_DISC,
    sideByte,
    writeU64Le(p.amountIn),
    writeU64Le(p.minOut),
  );
  return packIx(METADAO_AMM_PROGRAM, addrs, "ws,w,w,w,w,w,r,r,r", data);
}

export function decodeOmnipairPool(d: Uint8Array) {
  if (!hasDiscriminator(d, OMNIPAIR_PAIR_DISC)) return null;
  const cfTag = readU8(d, 146);
  if (cfTag !== 0 && cfTag !== 1) return null;
  const off = cfTag === 0 ? 147 : 149;
  if (d.length < off + 201) return null;
  const a = readNamedAddrs(d, "token0,token1,lpMint,rateModel", [8, 40, 72, 104]);
  const fee = readU16Le(d, 136);
  const r = readU64s(d, [off, off + 8, off + 16, off + 24] as const);
  if (!a || !r || fee === null || BigInt(fee) >= BPS_DENOMINATOR || !r[0] || !r[1]) return null;
  if (readU8(d, off + 200) !== 0 || a.token0 === a.token1) return null;
  return {
    ...a,
    swapFeeBps: BigInt(fee),
    reserve0: r[0],
    reserve1: r[1],
    cashReserve0: r[2],
    cashReserve1: r[3],
    reduceOnly: false,
  };
}
export type OmnipairPoolState = NonNullable<ReturnType<typeof decodeOmnipairPool>>;

const OMNI_HEAD =
  "pair,rateModel,futarchyAuthority,vaultIn,vaultOut,userTokenIn,userTokenOut,mintIn,mintOut,user";
export function buildOmnipairSwapIx(p: Addrs<`${typeof OMNI_HEAD},eventAuthority`> & SwapAmt): Ix {
  assertU64(p.amountIn, "omnipair amountIn");
  assertU64(p.minOut, "omnipair minOut", true);
  const tail = [TOKEN_PROGRAM, TOKEN_2022_PROGRAM, p.eventAuthority, OMNIPAIR_PROGRAM];
  return packIx(
    OMNIPAIR_PROGRAM,
    [...pick(p, OMNI_HEAD), ...tail],
    "w,w,r,w,w,w,w,r,r,ws,r,r,r,r",
    swapData(ANCHOR_SWAP_DISC, p.amountIn, p.minOut),
  );
}

const GH = "https://github.com/";
const swapRule = (
  program: Address,
  label: string,
  repo: string,
  name = "swap",
  bytes = ANCHOR_SWAP_DISC,
): SwapProgramRule => ({
  program,
  label,
  discriminators: [{ bytes, name, source: `${GH}${repo} (2026-12-13)` }],
});

const PF_SRC = `${GH}pump-fun/pump-public-docs (2026-12-13)`;
export const BONDING_PROGRAM_RULES: readonly SwapProgramRule[] = [
  {
    program: PUMPFUN_PROGRAM,
    label: "pump.fun",
    discriminators: [
      { bytes: PUMPFUN_BUY_DISC, name: "buy", source: PF_SRC },
      { bytes: PUMPFUN_SELL_DISC, name: "sell", source: PF_SRC },
    ],
  },
  swapRule(METEORA_DAMM_V1_PROGRAM, "Meteora DAMM v1", "MeteoraAg/dynamic-amm-sdk"),
  swapRule(DOOAR_PROGRAM, "DOOAR V2", "solana-labs/solana-program-library", "Swap", DOOAR_SWAP_TAG),
  swapRule(METADAO_AMM_PROGRAM, "MetaDAO Futarchy AMM", "metaDAOproject/programs"),
  swapRule(OMNIPAIR_PROGRAM, "Omnipair", "omnipair/omnipair-rs"),
];
