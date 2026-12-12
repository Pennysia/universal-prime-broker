/**
 * Pure bigint equal-weight basket math, SOL cushion estimates, and shared leg state types
 * for one-checkout bundle buying on `/category/[slug]`.
 */
import { errorCodeOf } from "@upb/core/contract/errors";
import { parseDecimal } from "@upb/core/decimal";
import { formatAmount, formatScaled } from "@upb/core/format";
import type { Mint, Raw } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { EnrichedToken } from "../../lib/market/catalog";
import { errorCopy } from "../../lib/ui/errors";
import { WalletError } from "../../lib/wallet/signing";

export const USDC_DECIMALS = 6;
export const SOL_DECIMALS = 9;
export const MIN_LEG_USDC_RAW = 1_000_000n;
export const DEFAULT_BUNDLE_SLIPPAGE_BPS = 50;
export const BUNDLE_PRESETS_USD = ["50", "100", "250", "500"] as const;

/** Conservative per-leg SOL cushion: 0.001 SOL fee + 0.00204 SOL refundable ATA rent. */
export const SOL_FEE_PER_LEG_LAMPORTS = 1_000_000n;
export const SOL_RENT_PER_LEG_LAMPORTS = 2_040_000n;

const USDC_TOKEN = REVIEWED_TOKENS.find((t) => t.symbol === "USDC");
export const USDC_MINT: Mint = (USDC_TOKEN?.mint ??
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v") as Mint;

export type BundleTotalParse =
  | {
      readonly ok: true;
      readonly totalRaw: bigint;
      readonly parts: readonly bigint[];
    }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "too_small";
      readonly message: string;
    };

/** Splits `totalRaw` across `count` legs in pure bigint, assigning any remainder to early legs. */
export function splitEqually(totalRaw: bigint, count: number): readonly bigint[] {
  if (count <= 0) return [];
  const n = BigInt(count);
  const base = totalRaw / n;
  const remainder = totalRaw % n;
  const out: bigint[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(BigInt(i) < remainder ? base + 1n : base);
  }
  return out;
}

/** Parses a USDC total string and enforces the $1.00 minimum per leg in exact bigint. */
export function parseBundleTotalUsdc(input: string, legCount: number): BundleTotalParse {
  if (legCount < 2) {
    return { ok: false, reason: "invalid", message: "A bundle needs at least 2 tokens." };
  }
  const trimmed = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (trimmed === "") {
    return { ok: false, reason: "invalid", message: "Enter a USDC amount to split." };
  }
  const parsed = parseDecimal(trimmed, USDC_DECIMALS, "refuse");
  if (!parsed.ok || parsed.value <= 0n) {
    return {
      ok: false,
      reason: "invalid",
      message: "Enter a valid USDC amount (up to 6 decimals).",
    };
  }
  const minTotal = MIN_LEG_USDC_RAW * BigInt(legCount);
  if (parsed.value < minTotal) {
    return {
      ok: false,
      reason: "too_small",
      message: `Minimum $${legCount} USDC ($1.00 per token leg).`,
    };
  }
  return {
    ok: true,
    totalRaw: parsed.value,
    parts: splitEqually(parsed.value, legCount),
  };
}

export interface SolCushionEstimate {
  readonly feeLamports: bigint;
  readonly rentLamports: bigint;
  readonly totalLamports: bigint;
  readonly feeText: string;
  readonly rentText: string;
  readonly totalText: string;
}

export function estimateSolCushion(legCount: number): SolCushionEstimate {
  const n = BigInt(Math.max(0, legCount));
  const feeLamports = SOL_FEE_PER_LEG_LAMPORTS * n;
  const rentLamports = SOL_RENT_PER_LEG_LAMPORTS * n;
  const totalLamports = feeLamports + rentLamports;
  return {
    feeLamports,
    rentLamports,
    totalLamports,
    feeText: `${formatScaled(feeLamports, SOL_DECIMALS, 5)} SOL`,
    rentText: `${formatScaled(rentLamports, SOL_DECIMALS, 5)} SOL`,
    totalText: `${formatScaled(totalLamports, SOL_DECIMALS, 5)} SOL`,
  };
}

export type BundleLegPhase =
  | "idle"
  | "quoting"
  | "quoted"
  | "building"
  | "signing"
  | "submitting"
  | "submitted"
  | "error";

export interface BundleLegState {
  readonly mint: Mint;
  readonly symbol: string;
  readonly decimals: number;
  readonly sellRaw: bigint;
  readonly phase: BundleLegPhase;
  readonly quoteId: string | null;
  readonly offerId: string | null;
  readonly provider: ProviderId | null;
  readonly expectedOutRaw: Raw | null;
  readonly minOutRaw: Raw | null;
  readonly orderId: string | null;
  readonly signature: string | null;
  readonly error: string | null;
}

export function initialBundleLegs(
  tokens: readonly EnrichedToken[],
  parts: readonly bigint[],
): readonly BundleLegState[] {
  return tokens.map((token, idx) => ({
    mint: token.mint,
    symbol: token.symbol,
    decimals: token.decimals,
    sellRaw: parts[idx] ?? 0n,
    phase: "idle",
    quoteId: null,
    offerId: null,
    provider: null,
    expectedOutRaw: null,
    minOutRaw: null,
    orderId: null,
    signature: null,
    error: null,
  }));
}

export function formatUsdcLeg(raw: bigint): string {
  return `$${formatAmount(raw, USDC_DECIMALS)}`;
}

export function describeBundleError(error: unknown, step: "read" | "build" | "submit"): string {
  const code = errorCodeOf(error);
  if (code !== null) return errorCopy(code, step).line;
  if (error instanceof WalletError) {
    if (error.code === "rejected") return "Signature cancelled in wallet.";
    if (error.code === "expired") return "Quotes expired before signing — refresh and try again.";
    if (error.code === "changed") return "Wallet altered transaction bytes — refused for safety.";
    if (error.code === "unsupported") return "Wallet does not support batch signing.";
    return error.message;
  }
  return error instanceof Error ? error.message : "Unexpected error.";
}

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
