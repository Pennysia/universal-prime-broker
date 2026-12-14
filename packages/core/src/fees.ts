/**
 * Fee math and the one netOut. Every fee is a FeeLine in the mint it is paid in; only lines the
 * wallet pays and cannot get back count against what the user receives.
 */
import { ceilDiv, convert, crossPrice } from "./bps";
import {
  type Lamports,
  type MicroLamportsPerCu,
  type Mint,
  type Price,
  type Raw,
  raw,
  type TokenAmount,
  U64_MAX,
  type UnixMs,
} from "./model/amount";
import type { FeeLine, NetOut, NetOutFn, PriceLookup } from "./model/fees";
import { MAX_AGE_MS, type Observed } from "./model/observed";
import { usable } from "./observed";

/* ------------------------------------------------------------------------------------------
 * Fee and rent constants, each with where it comes from. "Solana" values are protocol facts;
 * "policy" values are our own limits (design 3.3, 3.5, 5.4, 6.3) and change only with review.
 * Rent is NEVER a constant: it is read from the chain per account size (getMinimum
 * BalanceForRentExemption) or from the landed transaction; only the sizes live here.
 * ---------------------------------------------------------------------------------------- */

/** Native SOL fees are lines in the wrapped-SOL mint. Solana: the native mint. */
export const SOL_MINT = "So11111111111111111111111111111111111111112" as Mint;
/** Solana: 1 SOL = 10^9 lamports. */
export const SOL_DECIMALS = 9;
/** Solana: 5,000 lamports per signature (https://solana.com/docs/core/fees, 2026-12-11). */
export const BASE_FEE_LAMPORTS_PER_SIGNATURE = 5_000n;
/** Solana: compute-unit prices are in micro-lamports (https://solana.com/docs/core/fees). */
export const MICRO_LAMPORTS_PER_LAMPORT = 1_000_000n;
/** Solana: the maximum compute-unit limit of one transaction (same page). */
export const MAX_COMPUTE_UNIT_LIMIT = 1_400_000;
/** Policy (design 3.5): our floor on the compute-unit price, in micro-lamports per unit. */
export const MIN_COMPUTE_UNIT_PRICE = 1_000n as MicroLamportsPerCu;
/** Policy (design 3.5): the priority fee of one transaction is at most 0.001 SOL. */
export const MAX_PRIORITY_LAMPORTS = 1_000_000n as Lamports;
/**
 * Helius Sender with `swqos_only=true`: the minimum landing tip, 0.000005 SOL
 * (https://www.helius.dev/docs/sending-transactions/sender, checked 2026-11-16).
 */
export const TIP_MIN_LAMPORTS = 5_000n as Lamports;
/** Policy (design 3.5): the policy refuses any tip above this. */
export const TIP_MAX_LAMPORTS = 10_000n as Lamports;
/** Policy (design 6.3): SOL kept back after an order, for later fees: 0.01 SOL. */
export const SOL_RESERVE_LAMPORTS = 10_000_000n as Lamports;
/** Policy: hard maximum protocol/provider fee we ever permit (100 bps = 1.00% of swap). */
export const MAX_PROTOCOL_FEE_BPS = 100;
/**
 * Solana: account sizes whose rent we read from the chain. SPL token account 165 bytes;
 * Token-2022 associated account 170 (165 + account type + ImmutableOwner TLV header). A
 * Token-2022 mint with more account extensions makes larger accounts: read rent from meta.
 */
export const TOKEN_ACCOUNT_SIZE = { "spl-token": 165, "token-2022": 170 } as const;

export type FeeBasis = FeeLine["basis"];
export type FeePayer = FeeLine["payer"];

function solLine(
  kind: FeeLine["kind"],
  lamports: bigint,
  basis: FeeBasis,
  payer: FeePayer,
  recoverable: boolean,
  to: string | null,
): FeeLine {
  return { kind, amount: { mint: SOL_MINT, raw: raw(lamports) }, basis, payer, recoverable, to };
}

/** True when a line reduces what the user receives: wallet-paid, non-recoverable, and not already included in quote. */
export function countsAgainstUser(line: FeeLine): boolean {
  return line.payer === "wallet" && !line.recoverable && line.included !== true;
}

/** True when a protocol/provider fee is strictly within MAX_PROTOCOL_FEE_BPS (<= 1.00% of base). */
export function withinProtocolFeeCap(feeAmount: bigint, baseAmount: bigint): boolean {
  if (feeAmount < 0n || baseAmount <= 0n) return false;
  return feeAmount * 10_000n <= baseAmount * BigInt(MAX_PROTOCOL_FEE_BPS);
}

/** 5,000 lamports per signature; exact, because we know the signatures we ask for. */
export function baseFee(signatures: number, payer: FeePayer = "wallet"): FeeLine {
  if (!Number.isInteger(signatures) || signatures < 1 || signatures > 127) {
    throw new RangeError(`signatures ${signatures} outside 1..127`);
  }
  const lamports = BASE_FEE_LAMPORTS_PER_SIGNATURE * BigInt(signatures);
  return solLine("base", lamports, "exact", payer, false, null);
}

/** A priority fee in lamports (see priorityLamports): estimated at quote time, exact once built. */
export function priorityFee(
  lamports: Lamports,
  basis: FeeBasis,
  payer: FeePayer = "wallet",
): FeeLine {
  return solLine("priority", lamports, basis, payer, false, null);
}

/** A landing tip to `to` (a published tip account). */
export function tipFee(
  lamports: Lamports,
  to: string,
  basis: FeeBasis = "exact",
  payer: FeePayer = "wallet",
): FeeLine {
  return solLine("tip", lamports, basis, payer, false, to);
}

/**
 * Rent for an account the transaction opens: the ACTUAL lamports (read from the chain or the
 * landed transaction, never a constant). Recoverable when the wallet can close the account and
 * get it back; shown, but not counted against the user.
 */
export function accountRent(
  lamports: Lamports,
  recoverable: boolean,
  payer: FeePayer = "wallet",
  basis: FeeBasis = "exact",
): FeeLine {
  return solLine("account_rent", lamports, basis, payer, recoverable, null);
}

/** A fee taken by someone other than the network or the route, in the mint it was paid in. */
export function thirdPartyFee(
  amount: TokenAmount,
  to: string | null,
  basis: FeeBasis = "exact",
  payer: FeePayer = "wallet",
  included = false,
): FeeLine {
  return included
    ? { kind: "third_party", amount, basis, payer, recoverable: false, to, included: true }
    : { kind: "third_party", amount, basis, payer, recoverable: false, to };
}

/**
 * The priority fee the runtime charges: ⌈limit × price / 10^6⌉ lamports. The limit (not the
 * units consumed) is what is paid for.
 */
export function priorityLamports(limit: number, price: MicroLamportsPerCu): Lamports {
  if (!Number.isInteger(limit) || limit < 0 || limit > MAX_COMPUTE_UNIT_LIMIT) {
    throw new RangeError(`compute-unit limit ${limit} outside 0..${MAX_COMPUTE_UNIT_LIMIT}`);
  }
  if (price < 0n) throw new RangeError("compute-unit price must be ≥ 0");
  return ceilDiv(BigInt(limit) * price, MICRO_LAMPORTS_PER_LAMPORT) as Lamports;
}

/** True when a priority fee is within MAX_PRIORITY_LAMPORTS. */
export function withinPriorityCap(fee: Lamports): boolean {
  return fee >= 0n && fee <= MAX_PRIORITY_LAMPORTS;
}

/** Decimals of a mint (0..18); null when unknown, which makes a conversion impossible. */
export type DecimalsLookup = (mint: Mint) => number | null;

/** A price for exactly (base, quote) that is fresh enough to convert a fee; else null. */
function feePrice(
  prices: PriceLookup,
  base: Mint,
  quote: Mint | "usd",
  now: UnixMs,
): Observed<Price> | null {
  const found = prices(base, quote);
  if (!usable(found, now, MAX_AGE_MS.feeConversion)) return null;
  return found.value.base === base && found.value.quote === quote ? found : null;
}

/**
 * One fee in raw units of `outMint`, rounded up (against the user): directly when a fee-mint
 * price in the output mint is known, else through two USD prices. Null when neither is.
 */
function feeInOutput(
  fee: TokenAmount,
  outMint: Mint,
  prices: PriceLookup,
  now: UnixMs,
  decimals: DecimalsLookup,
  used: Observed<Price>[],
): bigint | null {
  if (fee.mint === outMint || fee.raw === 0n) return fee.raw;
  const from = decimals(fee.mint);
  const to = decimals(outMint);
  if (from === null || to === null) return null;
  const direct = feePrice(prices, fee.mint, outMint, now);
  if (direct !== null) {
    used.push(direct);
    return convert(fee, from, direct.value, to, "ceil")?.raw ?? null;
  }
  const feeUsd = feePrice(prices, fee.mint, "usd", now);
  const outUsd = feePrice(prices, outMint, "usd", now);
  if (feeUsd === null || outUsd === null) return null;
  const cross = crossPrice(feeUsd.value, outUsd.value, "ceil");
  if (cross === null) return null;
  used.push(feeUsd, outUsd);
  return convert(fee, from, cross, to, "ceil")?.raw ?? null;
}

/**
 * The one netOut behind ranking, offer rows, "vs best", the receipt and the report: the gross
 * output minus every wallet-paid, non-recoverable fee, converted into the output mint with
 * prices no older than MAX_AGE_MS.feeConversion and rounded against the user. `fees` and `net`
 * are null when any counted fee cannot be converted; never a guess. When the counted fees exceed
 * the gross, `fees` is known but `net` is null: gross − fees is negative, which a Raw cannot
 * hold, and 0 would hide what the user lost. So a non-null net is always gross − fees exactly.
 */
export function netOut(
  out: TokenAmount,
  fees: readonly FeeLine[],
  prices: PriceLookup,
  now: UnixMs,
  decimals: DecimalsLookup,
): NetOut {
  const used: Observed<Price>[] = [];
  let total = 0n;
  for (const line of fees) {
    if (!countsAgainstUser(line)) continue;
    const inOut = feeInOutput(line.amount, out.mint, prices, now, decimals, used);
    if (inOut === null) return { gross: out.raw, fees: null, net: null, conversion: [] };
    total += inOut;
  }
  if (total > U64_MAX) return { gross: out.raw, fees: null, net: null, conversion: [] };
  const net = total > out.raw ? null : ((out.raw - total) as Raw);
  return { gross: out.raw, fees: total as Raw, net, conversion: [...new Set(used)] };
}

/**
 * netOut bound to one decimals lookup, as the model's four-argument NetOutFn. A price is per
 * whole token, so converting a fee needs both mints' decimals; code typed against NetOutFn
 * takes this rather than netOut itself.
 */
export function netOutFor(decimals: DecimalsLookup): NetOutFn {
  return (out, fees, prices, now) => netOut(out, fees, prices, now, decimals);
}
