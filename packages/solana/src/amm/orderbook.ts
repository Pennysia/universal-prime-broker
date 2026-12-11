/**
 * On-chain Level-2 CLOB fill math (`quoteOrderbookLevels`), swap instruction builders,
 * and SwapProgramRule allowlists for:
 * - Manifest (MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms)
 * - Raydium LaunchLab (LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj)
 */
import { type Address, address } from "@solana/kit";
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { Ix, SwapProgramRule } from "../types";
import {
  type AmmQuoteResult,
  acct,
  applySlippageFloor,
  assertU64,
  BPS_DENOMINATOR,
  ceilDiv,
  computePriceImpactBps,
  concatBytes,
  minBigInt,
  U64_MAX,
  writeU64Le,
} from "./types";

export const MANIFEST_PROGRAM: Address = address("MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms");
export const RAYDIUM_LAUNCHLAB_PROGRAM: Address = address(
  "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj",
);

const MANIFEST_SWAP_OPCODE = Uint8Array.from([4]);
const LAUNCHLAB_BUY_EXACT_IN = Uint8Array.from([250, 234, 13, 123, 213, 156, 19, 236]);
const LAUNCHLAB_SELL_EXACT_IN = Uint8Array.from([149, 39, 222, 155, 211, 124, 152, 26]);

export const ORDERBOOK_PRICE_SCALE = 10n ** 18n;

export interface OrderbookLevel {
  /** Quote raw units per base raw unit, scaled by 10^18. */
  priceE18: bigint;
  /** Resting size in base raw units. */
  baseSize: bigint;
  /** Optional expiration slot (0n or omitted = GTC). */
  lastValidSlot?: bigint;
}

export interface OrderbookQuoteParams {
  amountIn: bigint;
  /** True = selling base against bids; false = spending quote against asks. */
  baseIn: boolean;
  /** Best price first: descending for bids (baseIn), ascending for asks (!baseIn). */
  levels: readonly OrderbookLevel[];
  slippageBps: bigint;
  takerFeeBps?: bigint;
  currentSlot?: bigint;
  paused?: boolean;
}

export interface OrderbookQuoteResult extends AmmQuoteResult {
  levelsFilled: number;
  amountConsumed: bigint;
}

/**
 * Exact bigint Level-2 CLOB fill. Fails closed on paused market, empty book, unsorted/invalid
 * prices, insufficient depth, or overflow. Fees round up against trader; output floors down.
 */
export function quoteOrderbookLevels(p: OrderbookQuoteParams): OrderbookQuoteResult | null {
  if (p.paused) return null;
  if (p.amountIn <= 0n || p.amountIn > U64_MAX || p.levels.length === 0) return null;
  const takerFeeBps = p.takerFeeBps ?? 0n;
  if (takerFeeBps < 0n || takerFeeBps >= BPS_DENOMINATOR) return null;
  const slot = p.currentSlot ?? 0n;

  let prevPrice: bigint | null = null;
  for (const lvl of p.levels) {
    if (lvl.priceE18 <= 0n || lvl.baseSize < 0n) return null;
    if (lvl.lastValidSlot !== undefined && lvl.lastValidSlot > 0n && lvl.lastValidSlot < slot) {
      continue;
    }
    if (lvl.baseSize === 0n) continue;
    if (prevPrice !== null && (p.baseIn ? lvl.priceE18 > prevPrice : lvl.priceE18 < prevPrice)) {
      return null;
    }
    prevPrice = lvl.priceE18;
  }

  let remainingIn = p.amountIn;
  let grossOut = 0n;
  let levelsFilled = 0;
  let bestPrice: bigint | null = null;

  for (const lvl of p.levels) {
    if (remainingIn === 0n) break;
    if (lvl.lastValidSlot !== undefined && lvl.lastValidSlot > 0n && lvl.lastValidSlot < slot) {
      continue;
    }
    if (lvl.baseSize === 0n) continue;
    if (bestPrice === null) bestPrice = lvl.priceE18;

    if (p.baseIn) {
      const matchedBase = minBigInt(remainingIn, lvl.baseSize);
      const quoteOut = (matchedBase * lvl.priceE18) / ORDERBOOK_PRICE_SCALE;
      if (quoteOut === 0n && matchedBase === remainingIn) return null;
      grossOut += quoteOut;
      remainingIn -= matchedBase;
    } else {
      const maxBaseAtQuote = (remainingIn * ORDERBOOK_PRICE_SCALE) / lvl.priceE18;
      if (maxBaseAtQuote === 0n) break;
      const matchedBase = minBigInt(maxBaseAtQuote, lvl.baseSize);
      const quoteCost = ceilDiv(matchedBase * lvl.priceE18, ORDERBOOK_PRICE_SCALE);
      if (quoteCost === null || quoteCost > remainingIn) return null;
      grossOut += matchedBase;
      remainingIn -= quoteCost;
      if (matchedBase < lvl.baseSize) {
        levelsFilled += 1;
        remainingIn = 0n;
        break;
      }
    }
    levelsFilled += 1;
    if (grossOut > U64_MAX) return null;
  }

  if (remainingIn > 0n || grossOut <= 0n || bestPrice === null) return null;
  const feeAmount = ceilDiv(grossOut * takerFeeBps, BPS_DENOMINATOR);
  if (feeAmount === null || feeAmount >= grossOut) return null;
  const amountOut = grossOut - feeAmount;
  if (amountOut <= 0n || amountOut > U64_MAX) return null;

  const minOut = applySlippageFloor(amountOut, p.slippageBps);
  if (minOut === null) return null;
  const spotOut = p.baseIn
    ? (p.amountIn * bestPrice) / ORDERBOOK_PRICE_SCALE
    : (p.amountIn * ORDERBOOK_PRICE_SCALE) / bestPrice;

  return {
    amountOut,
    feeAmount,
    minOut,
    priceImpactBps: computePriceImpactBps(spotOut, amountOut),
    levelsFilled,
    amountConsumed: p.amountIn,
  };
}

export interface ManifestSwapArgs {
  user: Address;
  market: Address;
  userBaseAccount: Address;
  userQuoteAccount: Address;
  baseVault: Address;
  quoteVault: Address;
  baseIn: boolean;
  amountIn: bigint;
  minOut: bigint;
  globalAccounts?: { global: Address; globalVault: Address };
}

export function buildManifestSwapIx(p: ManifestSwapArgs): Ix {
  assertU64(p.amountIn, "manifest amountIn");
  assertU64(p.minOut, "manifest minOut", true);
  const accounts = [
    acct(p.user, "rs"),
    acct(p.market, "w"),
    acct(SYSTEM_PROGRAM, "r"),
    acct(p.userBaseAccount, "w"),
    acct(p.userQuoteAccount, "w"),
    acct(p.baseVault, "w"),
    acct(p.quoteVault, "w"),
    acct(TOKEN_PROGRAM, "r"),
  ];
  if (p.globalAccounts !== undefined) {
    accounts.push(acct(p.globalAccounts.global, "w"), acct(p.globalAccounts.globalVault, "w"));
  }
  return {
    programAddress: MANIFEST_PROGRAM,
    accounts,
    data: concatBytes(
      MANIFEST_SWAP_OPCODE,
      writeU64Le(p.amountIn),
      writeU64Le(p.minOut),
      Uint8Array.from([p.baseIn ? 1 : 0, 1]),
    ),
  };
}

export interface LaunchLabSwapArgs {
  side: "buy" | "sell";
  user: Address;
  authority: Address;
  globalConfig: Address;
  platformConfig: Address;
  pool: Address;
  userBaseAccount: Address;
  userQuoteAccount: Address;
  baseVault: Address;
  quoteVault: Address;
  baseMint: Address;
  quoteMint: Address;
  baseTokenProgram: Address;
  quoteTokenProgram: Address;
  eventAuthority: Address;
  platformFeeVault: Address;
  creatorFeeVault: Address;
  amountIn: bigint;
  minOut: bigint;
}

export function buildRaydiumLaunchLabSwapIx(p: LaunchLabSwapArgs): Ix {
  assertU64(p.amountIn, "raydium-launchlab amountIn");
  assertU64(p.minOut, "raydium-launchlab minOut", true);
  const disc = p.side === "buy" ? LAUNCHLAB_BUY_EXACT_IN : LAUNCHLAB_SELL_EXACT_IN;
  return {
    programAddress: RAYDIUM_LAUNCHLAB_PROGRAM,
    accounts: [
      acct(p.user, "ws"),
      acct(p.authority, "r"),
      acct(p.globalConfig, "r"),
      acct(p.platformConfig, "r"),
      acct(p.pool, "w"),
      acct(p.userBaseAccount, "w"),
      acct(p.userQuoteAccount, "w"),
      acct(p.baseVault, "w"),
      acct(p.quoteVault, "w"),
      acct(p.baseMint, "r"),
      acct(p.quoteMint, "r"),
      acct(p.baseTokenProgram, "r"),
      acct(p.quoteTokenProgram, "r"),
      acct(p.eventAuthority, "r"),
      acct(RAYDIUM_LAUNCHLAB_PROGRAM, "r"),
      acct(SYSTEM_PROGRAM, "r"),
      acct(p.platformFeeVault, "w"),
      acct(p.creatorFeeVault, "w"),
    ],
    data: concatBytes(disc, writeU64Le(p.amountIn), writeU64Le(p.minOut), writeU64Le(0n)),
  };
}

export const ORDERBOOK_PROGRAM_RULES: readonly SwapProgramRule[] = [
  {
    program: MANIFEST_PROGRAM,
    label: "Manifest",
    discriminators: [
      {
        bytes: MANIFEST_SWAP_OPCODE,
        name: "Swap",
        source: "https://github.com/CKS-Systems/manifest (2026-12-11)",
      },
    ],
  },
  {
    program: RAYDIUM_LAUNCHLAB_PROGRAM,
    label: "Raydium LaunchLab",
    discriminators: [
      {
        bytes: LAUNCHLAB_BUY_EXACT_IN,
        name: "buy_exact_in",
        source: "https://github.com/raydium-io/raydium-idl (2026-12-11)",
      },
      {
        bytes: LAUNCHLAB_SELL_EXACT_IN,
        name: "sell_exact_in",
        source: "https://github.com/raydium-io/raydium-idl (2026-12-11)",
      },
    ],
  },
];
