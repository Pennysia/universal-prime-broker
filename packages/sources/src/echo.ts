/**
 * The central request-echo and invariant check (design 3.4, 7.1): every provider answer is
 * compared with what we asked before it becomes a quote or swap parts. The mints and the
 * amount must echo the request, the output must be positive, the provider's own minimum must
 * sit between our floor and its output, a stated slippage must be ours, and any platform fee
 * is refused (we charge none and accept none).
 */
import { floorAfterSlippage } from "@upb/core/bps";
import { type Raw, raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { ProviderFailure } from "./http-source";

export interface Echo {
  inMint: unknown;
  outMint: unknown;
  /** The input amount as the provider states it (decimal string or bigint). */
  amountIn: unknown;
  out: Raw;
  providerMin: Raw;
  /** The slippage the provider says it applied, when it states one. */
  slippageBps?: unknown;
  /** Platform fees in bps as stated (absent or null = none stated). Any non-zero is refused. */
  platformFeeBps?: readonly unknown[];
}

export type EchoRefusal =
  | "mint_mismatch"
  | "amount_mismatch"
  | "zero_out"
  | "min_above_out"
  | "min_below_floor"
  | "slippage_mismatch"
  | "platform_fee";

export type EchoResult = { ok: true; floor: Raw } | { ok: false; reason: EchoRefusal };

function sameAmount(stated: unknown, amount: Raw): boolean {
  if (typeof stated === "bigint") return stated === amount;
  if (typeof stated !== "string") return false;
  try {
    return raw(stated) === amount;
  } catch {
    return false;
  }
}

function noFee(fee: unknown): boolean {
  return fee === undefined || fee === null || fee === 0 || fee === "0";
}

export function checkEcho(request: QuoteRequest, echo: Echo): EchoResult {
  if (echo.inMint !== request.sell || echo.outMint !== request.buy) {
    return { ok: false, reason: "mint_mismatch" };
  }
  if (!sameAmount(echo.amountIn, request.amount)) return { ok: false, reason: "amount_mismatch" };
  if (echo.slippageBps !== undefined && echo.slippageBps !== request.slippageBps) {
    return { ok: false, reason: "slippage_mismatch" };
  }
  if (!(echo.platformFeeBps ?? []).every(noFee)) return { ok: false, reason: "platform_fee" };
  if (echo.out <= 0n) return { ok: false, reason: "zero_out" };
  if (echo.providerMin > echo.out) return { ok: false, reason: "min_above_out" };
  const floor = floorAfterSlippage(echo.out, request.slippageBps);
  if (echo.providerMin < floor) return { ok: false, reason: "min_below_floor" };
  return { ok: true, floor };
}

/** How a refusal is reported: an empty route is `no_route`, anything else is not trusted. */
export function echoStatus(reason: EchoRefusal): ProviderFailure {
  return reason === "zero_out" ? "no_route" : "invalid_response";
}
