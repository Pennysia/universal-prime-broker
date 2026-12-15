/**
 * Exact `bigint` executable-depth vs CoinGecko global reference pricing (`shopPrices`).
 * Enforces `MAX_AGE_MS.shopGate` freshness on both USDC and target token legs and fails
 * closed with an explicit reason whenever reference data or token decimals are absent/stale.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import { BPS_ONE, ceilDiv } from "@upb/core/bps";
import { toDecimalString } from "@upb/core/decimal";
import {
  decimals as checkDecimals,
  type Mint,
  type Price,
  type PriceE18,
  type UnixMs,
} from "@upb/core/model/amount";
import { MAX_AGE_MS, type Observed } from "@upb/core/model/observed";
import type { Logger } from "@upb/core/model/runtime";
import { MAX_FUTURE_SKEW_MS, usable } from "@upb/core/observed";
import { crashFields } from "../../infra/log";

const USDC_UNIT = 1_000_000n;

export type DepthReferenceReason = "no_reference" | "stale_reference" | "decimals_unknown";

export type DepthReferenceResult =
  | {
      readonly ok: true;
      readonly targetDecimals: number;
      readonly usdcPriceUsdE18: PriceE18;
      readonly targetPriceUsdE18: PriceE18;
      readonly referencePriceUsd: string;
      readonly referenceObservedAt: UnixMs;
    }
  | {
      readonly ok: false;
      readonly reason: DepthReferenceReason;
    };

/**
 * Exact `bigint` bps spread comparing a USDC -> target executable fill against CoinGecko's
 * global USD reference prices (`ceil(((expected - actual) * 10_000) / expected)`).
 * Positive = worse execution than global reference (cost); negative = price improvement.
 * Returns null if any input is non-positive.
 */
export function computeVsReferenceBps(params: {
  readonly amountIn: bigint;
  readonly out: bigint;
  readonly targetDecimals: number;
  readonly usdcPriceUsdE18: PriceE18;
  readonly targetPriceUsdE18: PriceE18;
}): number | null {
  const { amountIn, out, targetDecimals, usdcPriceUsdE18, targetPriceUsdE18 } = params;
  if (amountIn <= 0n || out <= 0n || usdcPriceUsdE18 <= 0n || targetPriceUsdE18 <= 0n) {
    return null;
  }
  const safeDecimals = checkDecimals(targetDecimals);
  const expected = amountIn * 10n ** BigInt(safeDecimals) * usdcPriceUsdE18;
  const actual = out * USDC_UNIT * targetPriceUsdE18;
  if (expected <= 0n) return null;
  const bps = ceilDiv((expected - actual) * BPS_ONE, expected);
  const num = Number(bps);
  return Object.is(num, -0) ? 0 : num;
}

/** True when a reference timestamp is within `MAX_AGE_MS.shopGate` and clock skew bounds. */
export function isDepthReferenceFresh(observedAt: UnixMs | null, now: UnixMs): boolean {
  if (observedAt === null) return false;
  const age = now - observedAt;
  return age <= MAX_AGE_MS.shopGate && age >= -MAX_FUTURE_SKEW_MS;
}

function validUsdPrice(
  obs: Observed<Price> | null | undefined,
  mint: Mint,
): Observed<Price> | null {
  if (obs === null || obs === undefined) return null;
  return obs.value.base === mint && obs.value.quote === "usd" && obs.value.value > 0n ? obs : null;
}

async function fetchShopPrices(
  coingecko: Pick<CoinGecko, "shopPrices">,
  mints: readonly Mint[],
  signal: AbortSignal,
  log: Logger,
): Promise<ReadonlyMap<Mint, Observed<Price> | null>> {
  const empty = new Map<Mint, Observed<Price> | null>(mints.map((m) => [m, null]));
  if (signal.aborted) return empty;
  let onAbort = (): void => undefined;
  const aborted = new Promise<ReadonlyMap<Mint, Observed<Price> | null>>((resolve) => {
    onAbort = () => resolve(empty);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  const loaded = coingecko.shopPrices(mints).catch((thrown: unknown) => {
    log.warn("quote.reference_failed", crashFields(thrown));
    return empty;
  });
  try {
    return await Promise.race([loaded, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** Loads and freshness-gates CoinGecko USD references for USDC and `targetMint`. */
export async function loadDepthReference(params: {
  readonly usdcMint: Mint;
  readonly targetMint: Mint;
  readonly targetDecimals: number | null;
  readonly coingecko: Pick<CoinGecko, "shopPrices"> | undefined;
  readonly now: UnixMs;
  readonly signal: AbortSignal;
  readonly log: Logger;
}): Promise<DepthReferenceResult> {
  const { usdcMint, targetMint, targetDecimals, coingecko, now, signal, log } = params;
  if (coingecko === undefined) return { ok: false, reason: "no_reference" };
  if (targetDecimals === null) return { ok: false, reason: "decimals_unknown" };

  const prices = await fetchShopPrices(coingecko, [usdcMint, targetMint], signal, log);
  const usdcRef = validUsdPrice(prices.get(usdcMint), usdcMint);
  const targetRef = validUsdPrice(prices.get(targetMint), targetMint);
  if (usdcRef === null || targetRef === null) return { ok: false, reason: "no_reference" };

  if (
    !usable(usdcRef, now, MAX_AGE_MS.shopGate) ||
    !usable(targetRef, now, MAX_AGE_MS.shopGate) ||
    usdcRef.observedAt === null ||
    targetRef.observedAt === null
  ) {
    return { ok: false, reason: "stale_reference" };
  }

  const referenceObservedAt = Math.min(targetRef.observedAt, usdcRef.observedAt) as UnixMs;

  return {
    ok: true,
    targetDecimals,
    usdcPriceUsdE18: usdcRef.value.value,
    targetPriceUsdE18: targetRef.value.value,
    referencePriceUsd: toDecimalString(targetRef.value.value, 18),
    referenceObservedAt,
  };
}
