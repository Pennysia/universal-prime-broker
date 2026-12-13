/**
 * SPL Stake Pool (Sanctum LSTs), Archer Exchange, and Deriverse decoders, exact bigint
 * deposit math, swap instruction builders, and SwapProgramRule allowlists.
 */
import { type Address, address } from "@solana/kit";
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { AccountRole, Ix, SwapProgramRule } from "../types";
import { quoteOrderbookLevels } from "./orderbook";
import {
  type AmmQuoteResult,
  acct,
  applySlippageFloor,
  assertU64,
  ceilDiv,
  computePriceImpactBps,
  concatBytes,
  readAddress,
  readU8,
  readU64Le,
  U64_MAX,
  writeU32Le,
  writeU64Le,
} from "./types";

export const SPL_STAKE_POOL_PROGRAM: Address = address(
  "SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy",
);
export const ARCHER_PROGRAM: Address = address("Archer8kgiavM61GyusMzaaS2ft5sALtNsD1HxkUPMhy");
export const DERIVERSE_PROGRAM: Address = address("DRVSpZ2YUYYKgZP8XtLhAGtT1zYSCKzeHfb4DgRnrgqD");

const STAKE_POOL_DEPOSIT_SOL_TAG = Uint8Array.from([14]);
const ARCHER_SWAP_TAG = Uint8Array.from([15]);
const DERIVERSE_SWAP_TAG = Uint8Array.from([26]);
const I64_MAX = (1n << 63n) - 1n;

export interface StakePoolFee {
  numerator: bigint;
  denominator: bigint;
}

type Split<S extends string> = S extends `${infer H},${infer T}` ? H | Split<T> : S;
type Addrs<S extends string> = Record<Split<S>, Address>;
const pick = <S extends string>(obj: Addrs<S>, keys: S): Address[] =>
  keys.split(",").map((k) => obj[k as Split<S>]);

const packIx = (p: Address, addrs: readonly Address[], roles: string, data: Uint8Array): Ix => {
  const rs = roles.split(",") as AccountRole[];
  return { programAddress: p, accounts: addrs.map((a, i) => acct(a, rs[i] ?? "r")), data };
};

function skipBorsh(
  d: Uint8Array,
  pos: number | null,
  kind: "opt32" | "futFee" | "u8",
): number | null {
  if (pos === null) return null;
  const tag = readU8(d, pos);
  if (tag === null) return null;
  if (kind === "u8" || tag === 0) return pos + 1;
  if (kind === "opt32" && tag === 1) return pos + 33 <= d.length ? pos + 33 : null;
  if (kind === "futFee" && (tag === 1 || tag === 2)) return pos + 17 <= d.length ? pos + 17 : null;
  return null;
}

function readStakePoolFee(d: Uint8Array, pos: number): StakePoolFee | null {
  const denominator = readU64Le(d, pos);
  const numerator = readU64Le(d, pos + 8);
  if (denominator === null || numerator === null) return null;
  if (denominator === 0n ? numerator !== 0n : numerator >= denominator) return null;
  return { numerator, denominator };
}

/** Decodes Borsh `spl_stake_pool::state::StakePool`; fails closed on bad tags or truncation. */
export function decodeSplStakePool(d: Uint8Array) {
  if (readU8(d, 0) !== 1) return null;
  const reserveStake = readAddress(d, 130);
  const poolMint = readAddress(d, 162);
  const managerFeeAccount = readAddress(d, 194);
  const totalLamports = readU64Le(d, 258);
  const poolTokenSupply = readU64Le(d, 266);
  if (!reserveStake || !poolMint || !managerFeeAccount) return null;
  if (totalLamports === null || poolTokenSupply === null) return null;
  let pos = skipBorsh(d, 346, "futFee");
  pos = skipBorsh(d, pos, "opt32");
  pos = skipBorsh(d, pos, "opt32");
  if (pos === null) return null;
  pos = skipBorsh(d, pos + 32, "futFee");
  pos = skipBorsh(d, pos, "u8");
  pos = skipBorsh(d, pos, "opt32");
  if (pos === null) return null;
  const solDepositFee = readStakePoolFee(d, pos);
  if (!solDepositFee) return null;
  pos = skipBorsh(d, pos + 16, "u8");
  pos = skipBorsh(d, pos, "opt32");
  if (pos === null) return null;
  const solWithdrawalFee = readStakePoolFee(d, pos);
  if (!solWithdrawalFee) return null;
  return {
    poolMint,
    reserveStake,
    managerFeeAccount,
    totalLamports,
    poolTokenSupply,
    solDepositFee,
    solWithdrawalFee,
  };
}
export type SplStakePoolState = NonNullable<ReturnType<typeof decodeSplStakePool>>;

/** Exact bigint SPL Stake Pool SOL deposit quote: floor(lamportsIn * supply / totalLamports) - fee. */
export function quoteStakePoolDepositSol(p: {
  lamportsIn: bigint;
  totalLamports: bigint;
  poolTokenSupply: bigint;
  solDepositFee: StakePoolFee;
  slippageBps: bigint;
}): AmmQuoteResult | null {
  if (p.lamportsIn <= 0n || p.lamportsIn > U64_MAX) return null;
  if (p.totalLamports <= 0n || p.poolTokenSupply <= 0n) return null;
  const { numerator, denominator } = p.solDepositFee;
  if (numerator < 0n || denominator < 0n) return null;
  if (denominator === 0n ? numerator !== 0n : numerator >= denominator) return null;
  const grossOut = (p.lamportsIn * p.poolTokenSupply) / p.totalLamports;
  if (grossOut <= 0n || grossOut > U64_MAX) return null;
  const feeAmount = denominator === 0n ? 0n : ceilDiv(grossOut * numerator, denominator);
  if (feeAmount === null || feeAmount >= grossOut) return null;
  const amountOut = grossOut - feeAmount;
  const minOut =
    amountOut > 0n && amountOut <= U64_MAX ? applySlippageFloor(amountOut, p.slippageBps) : null;
  if (minOut === null) return null;
  return {
    amountOut,
    feeAmount,
    minOut,
    priceImpactBps: computePriceImpactBps(grossOut, amountOut),
  };
}

const STAKE_HEAD =
  "stakePool,withdrawAuthority,reserveStake,fundingAccount,destinationPoolAccount,managerFeeAccount,referralFeeAccount,poolMint";
export function buildStakePoolDepositSolIx(
  p: Addrs<typeof STAKE_HEAD> & {
    tokenProgram?: Address;
    solDepositAuthority?: Address;
    lamportsIn: bigint;
  },
): Ix {
  assertU64(p.lamportsIn, "spl-stake-pool lamportsIn");
  const extra = p.solDepositAuthority !== undefined ? [p.solDepositAuthority] : [];
  const roles = extra.length > 0 ? "w,r,w,ws,w,w,w,w,r,r,rs" : "w,r,w,ws,w,w,w,w,r,r";
  const addrs = [...pick(p, STAKE_HEAD), SYSTEM_PROGRAM, p.tokenProgram ?? TOKEN_PROGRAM, ...extra];
  return packIx(
    SPL_STAKE_POOL_PROGRAM,
    addrs,
    roles,
    concatBytes(STAKE_POOL_DEPOSIT_SOL_TAG, writeU64Le(p.lamportsIn)),
  );
}

/** Reuses the exact Level-2 CLOB fill engine for Archer Exchange quotes. */
export const quoteArcherOrderbook = quoteOrderbookLevels;

const ARCHER_HEAD =
  "taker,market,builderFeeWallet,baseMint,quoteMint,baseVault,quoteVault,takerBaseAccount,takerQuoteAccount";
export function buildArcherSwapIx(
  p: Addrs<typeof ARCHER_HEAD> & {
    baseTokenProgram?: Address;
    quoteTokenProgram?: Address;
    makerBooks: readonly Address[];
    side: "bid" | "ask";
    amountIn: bigint;
    minOut: bigint;
    builderFeePpm?: number;
  },
): Ix {
  assertU64(p.amountIn, "archer amountIn");
  assertU64(p.minOut, "archer minOut", true);
  const addrs = [
    ...pick(p, ARCHER_HEAD),
    p.baseTokenProgram ?? TOKEN_PROGRAM,
    p.quoteTokenProgram ?? TOKEN_PROGRAM,
    ...p.makerBooks,
  ];
  const roles = `rs,w,w,r,r,w,w,w,w,r,r${",w".repeat(p.makerBooks.length)}`;
  const data = concatBytes(
    ARCHER_SWAP_TAG,
    writeU64Le(p.amountIn),
    writeU64Le(p.minOut),
    Uint8Array.from([p.side === "bid" ? 0 : 1, 0]),
    writeU32Le(p.builderFeePpm ?? 0),
  );
  return packIx(ARCHER_PROGRAM, addrs, roles, data);
}

const DERIVERSE_HEAD =
  "user,authority,rootState,instrument,userBaseAccount,userQuoteAccount,baseVault,quoteVault,baseMint,quoteMint,bids,asks";
export function buildDeriverseSwapIx(
  p: Addrs<typeof DERIVERSE_HEAD> & {
    baseTokenProgram?: Address;
    quoteTokenProgram?: Address;
    instrId: number;
    baseIn: boolean;
    amountIn: bigint;
    minOut: bigint;
    limitPrice?: bigint;
  },
): Ix {
  assertU64(p.amountIn, "deriverse amountIn");
  assertU64(p.minOut, "deriverse minOut", true);
  const limitPrice = p.limitPrice ?? 0n;
  if (p.amountIn > I64_MAX || p.minOut > I64_MAX || limitPrice < 0n || limitPrice > I64_MAX) {
    throw new RangeError("deriverse: value out of positive i64 range");
  }
  const addrs = [
    ...pick(p, DERIVERSE_HEAD),
    p.baseTokenProgram ?? TOKEN_PROGRAM,
    p.quoteTokenProgram ?? TOKEN_PROGRAM,
  ];
  const data = concatBytes(
    DERIVERSE_SWAP_TAG,
    Uint8Array.from([p.baseIn ? 1 : 0, 0, 0]),
    writeU32Le(p.instrId),
    writeU64Le(limitPrice),
    writeU64Le(p.amountIn),
    writeU64Le(p.minOut),
  );
  return packIx(DERIVERSE_PROGRAM, addrs, "rs,r,r,w,w,w,w,w,r,r,w,w,r,r", data);
}

const mkRule = (
  program: Address,
  label: string,
  name: string,
  bytes: Uint8Array,
  url: string,
): SwapProgramRule => ({
  program,
  label,
  discriminators: [{ bytes, name, source: `${url} (2026-12-13)` }],
});

export const SPL_STAKE_POOL_RULE: SwapProgramRule = mkRule(
  SPL_STAKE_POOL_PROGRAM,
  "Sanctum / SPL Stake Pool",
  "DepositSol",
  STAKE_POOL_DEPOSIT_SOL_TAG,
  "https://github.com/solana-program/stake-pool",
);
export const ARCHER_PROGRAM_RULE: SwapProgramRule = mkRule(
  ARCHER_PROGRAM,
  "Archer Exchange",
  "Swap",
  ARCHER_SWAP_TAG,
  "https://github.com/ballista-tech/archer-sdk",
);
export const DERIVERSE_PROGRAM_RULE: SwapProgramRule = mkRule(
  DERIVERSE_PROGRAM,
  "Deriverse",
  "Swap",
  DERIVERSE_SWAP_TAG,
  "https://github.com/jup-ag/deriverse-sdk",
);

export const STAKE_CLOB_PROGRAM_RULES: readonly SwapProgramRule[] = [
  SPL_STAKE_POOL_RULE,
  ARCHER_PROGRAM_RULE,
  DERIVERSE_PROGRAM_RULE,
];
