/**
 * A quote request as the route reads it: the contract's query schema (positive u64 amount,
 * whole bps within MAX_SLIPPAGE_BPS, an on-curve taker), two different mints, both on the
 * reviewed list (their decimals and token program come from it, so no amount is ever read at
 * a guessed scale), and our floor for any quoted out.
 */
import { floorAfterSlippage } from "@upb/core/bps";
import { asSchema } from "@upb/core/contract/codec";
import { QuoteQuerySchema } from "@upb/core/contract/quote";
import type { Mint, Raw, TokenInfo } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { QuoteRequest } from "@upb/core/model/offer";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import type { Schema } from "../../http/types";

/** GET /api/v1/quote?sell&buy&amount&slippageBps[&taker] */
export const QUOTE_QUERY: Schema<QuoteRequest> = asSchema(QuoteQuerySchema);

export interface Pair {
  sell: TokenInfo;
  buy: TokenInfo;
}

export type PairRefusal = "same_mint" | "sell_not_reviewed" | "buy_not_reviewed";

export type TokenLookup = (mint: Mint) => TokenInfo | null;

/** Both tokens of a request, or why it is refused. */
export function pairOf(
  request: Pick<QuoteRequest, "sell" | "buy">,
  lookup: TokenLookup = reviewedToken,
): { ok: true; pair: Pair } | { ok: false; reason: PairRefusal } {
  if (request.sell === request.buy) return { ok: false, reason: "same_mint" };
  const sell = lookup(request.sell);
  if (sell === null) return { ok: false, reason: "sell_not_reviewed" };
  const buy = lookup(request.buy);
  if (buy === null) return { ok: false, reason: "buy_not_reviewed" };
  return { ok: true, pair: { sell, buy } };
}

/** pairOf, or a 400 naming the reason. */
export function requirePair(
  request: Pick<QuoteRequest, "sell" | "buy">,
  lookup: TokenLookup = reviewedToken,
): Pair {
  const result = pairOf(request, lookup);
  if (!result.ok) throw new ApiError("bad_request", "pair refused", { reason: result.reason });
  return result.pair;
}

export type AsyncTokenLookup = (mint: Mint) => Promise<TokenInfo | null>;

/** Async pair lookup supporting both reviewed and verified on-chain Solana ecosystem tokens. */
export async function requirePairAsync(
  request: Pick<QuoteRequest, "sell" | "buy">,
  lookup: AsyncTokenLookup,
): Promise<Pair> {
  if (request.sell === request.buy) {
    throw new ApiError("bad_request", "pair refused", { reason: "same_mint" });
  }
  const [sell, buy] = await Promise.all([lookup(request.sell), lookup(request.buy)]);
  if (sell === null) {
    throw new ApiError("bad_request", "pair refused", { reason: "sell_not_reviewed" });
  }
  if (buy === null) {
    throw new ApiError("bad_request", "pair refused", { reason: "buy_not_reviewed" });
  }
  return { sell, buy };
}

/** The minimum the user signs for a quoted out: floorAfterSlippage, rounded down. */
export function ourFloor(out: Raw, request: Pick<QuoteRequest, "slippageBps">): Raw {
  return floorAfterSlippage(out, request.slippageBps);
}
