/**
 * Hashflow route, price-level and amount checks (hashflow/NOTES.md):
 * - Indicative price levels are evaluated in exact bigint (never floats), respecting the
 *   first-level minimum and incremental depth, picking the best maker and rounding down.
 * - Firm RFQ quotes must match the taker, connect sell -> buy, cover at least our amount
 *   (pro-rating output down when the maker signed a larger amount), pass checkEcho, and
 *   remain valid past `now` (and ≥ 15 s at build).
 * - At build, a firm quote worse than `floorAfterSlippage(shownOut, slippageBps)` is refused.
 */
import { address } from "@solana/kit";
import { floorAfterSlippage, floorDiv, mulDiv } from "@upb/core/bps";
import { parseDecimal, priceE18FromDecimal } from "@upb/core/decimal";
import { E18, type Raw, U64_MAX, type UnixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { venueLabel } from "../labels";
import { routeHash } from "../route";
import type { MakerPriceLevels, ParsedRfqQuote, RawPriceLevel } from "./parse";
import { HASHFLOW_PROGRAM } from "./program";

export type CheckResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: ProviderFailure; reason: string };

export interface IndicativeQuote {
  readonly maker: string;
  readonly out: Raw;
  readonly providerMin: Raw;
  readonly route: RouteHop[];
  readonly routeHash: string;
}

export interface CheckedRfqQuote {
  readonly parsed: ParsedRfqQuote;
  readonly out: Raw;
  readonly providerMin: Raw;
  readonly expiresAt: UnixMs;
  readonly route: RouteHop[];
  readonly routeHash: string;
}

const bad = <T>(reason: string): CheckResult<T> => ({
  ok: false,
  status: "invalid_response",
  reason,
});

const noRoute = <T>(reason: string): CheckResult<T> => ({
  ok: false,
  status: "no_route",
  reason,
});

function evalMakerLevels(
  levels: readonly RawPriceLevel[],
  amount: Raw,
  sellDecimals: number,
  buyDecimals: number,
): CheckResult<Raw | null> {
  if (levels.length === 0) return { ok: true, value: null };
  const parsed: { qRaw: bigint; pE18: bigint }[] = [];
  for (const level of levels) {
    const q = parseDecimal(level.q, sellDecimals, "truncate");
    if (!q.ok) return bad("level_quantity");
    const p = priceE18FromDecimal(level.p);
    if (!p.ok) return bad("level_price");
    parsed.push({ qRaw: q.value, pE18: p.value });
  }
  const firstLevel = levels[0];
  const first = parsed[0];
  if (firstLevel === undefined || first === undefined) return { ok: true, value: null };
  // Maker guide section 3: the first level is also the minimum; 0 means any small amount.
  // Round non-zero digits past sellDecimals up so we never quote below the maker's minimum.
  const exactFirst = parseDecimal(firstLevel.q, sellDecimals, "refuse");
  const minRaw = exactFirst.ok ? exactFirst.value : first.qRaw + 1n;
  if (minRaw > 0n && amount < minRaw) return { ok: true, value: null };

  let remaining: bigint = amount;
  let weighted = 0n;
  for (const { qRaw, pE18 } of parsed) {
    if (remaining === 0n) break;
    if (qRaw === 0n) continue;
    const take = remaining < qRaw ? remaining : qRaw;
    weighted += take * pE18;
    remaining -= take;
  }
  if (remaining > 0n) return { ok: true, value: null };

  const out = floorDiv(weighted * 10n ** BigInt(buyDecimals), 10n ** BigInt(sellDecimals) * E18);
  if (out > U64_MAX) return bad("amount_overflow");
  if (out <= 0n) return { ok: true, value: null };
  return { ok: true, value: out as Raw };
}

/** Evaluates parsed price levels in exact bigint and returns the best indicative quote. */
export function priceFromLevels(
  makers: readonly MakerPriceLevels[],
  request: QuoteRequest,
): CheckResult<IndicativeQuote> {
  const sellInfo = reviewedToken(request.sell);
  const buyInfo = reviewedToken(request.buy);
  if (sellInfo === null || buyInfo === null) {
    return { ok: false, status: "unavailable", reason: "unreviewed_mint" };
  }
  if (sellInfo.program !== "spl-token" || buyInfo.program !== "spl-token") {
    return noRoute("token_2022");
  }

  let best: { maker: string; out: Raw } | null = null;
  for (const entry of makers) {
    const result = evalMakerLevels(
      entry.levels,
      request.amount,
      sellInfo.decimals,
      buyInfo.decimals,
    );
    if (!result.ok) return result;
    if (result.value === null) continue;
    if (
      best === null ||
      result.value > best.out ||
      (result.value === best.out && entry.maker < best.maker)
    ) {
      best = { maker: entry.maker, out: result.value };
    }
  }
  if (best === null) return noRoute("no_levels");

  const providerMin = floorAfterSlippage(best.out, request.slippageBps);
  const echo = checkEcho(request, {
    inMint: request.sell,
    outMint: request.buy,
    amountIn: request.amount,
    out: best.out,
    providerMin,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  if (echo.floor <= 0n) return noRoute("zero_floor");

  const venue = venueLabel({ program: null, label: best.maker, pool: HASHFLOW_PROGRAM });
  return {
    ok: true,
    value: {
      maker: best.maker,
      out: best.out,
      providerMin,
      route: [{ venue, inMint: request.sell, outMint: request.buy, shareBps: 10_000 }],
      routeHash: routeHash("hashflow", ["levels", best.maker, request.sell, request.buy]),
    },
  };
}

/** Validates a parsed firm RFQ quote against the request, taker, clock and minimum validity. */
export function checkFirmRfq(
  parsed: ParsedRfqQuote,
  request: QuoteRequest,
  taker: Wallet,
  now: UnixMs,
  minRemainingMs = 0,
): CheckResult<CheckedRfqQuote> {
  if (parsed.trader !== address(taker)) return bad("trader_mismatch");
  if (parsed.expiresAt <= now) return bad("quote_expired");
  if (minRemainingMs > 0 && parsed.expiresAt - now < minRemainingMs) {
    return noRoute("expiring_soon");
  }
  if (parsed.baseToken !== request.sell || parsed.quoteToken !== request.buy) {
    return bad("mint_mismatch");
  }
  if (parsed.baseTokenAmount < request.amount) return bad("amount_mismatch");

  const out =
    parsed.baseTokenAmount === request.amount
      ? parsed.quoteTokenAmount
      : (mulDiv(parsed.quoteTokenAmount, request.amount, parsed.baseTokenAmount, "floor") as Raw);

  // A firm RFQ quote executes at the exact signed rate, so providerMin equals out.
  const echo = checkEcho(request, {
    inMint: parsed.baseToken,
    outMint: parsed.quoteToken,
    amountIn: request.amount,
    out,
    providerMin: out,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  if (echo.floor <= 0n) return noRoute("zero_floor");

  const venue = venueLabel({
    program: HASHFLOW_PROGRAM,
    label: "Hashflow RFQ",
    pool: parsed.pool,
  });
  return {
    ok: true,
    value: {
      parsed,
      out,
      providerMin: out,
      expiresAt: parsed.expiresAt,
      route: [{ venue, inMint: request.sell, outMint: request.buy, shareBps: 10_000 }],
      routeHash: routeHash("hashflow", ["rfq", parsed.pool, request.sell, request.buy]),
    },
  };
}

/** Checks that a freshly re-quoted firm output meets the floor of the quote shown to the user. */
export function checkBuildFloor(
  firmOut: Raw,
  shownOut: Raw,
  slippageBps: number,
): CheckResult<Raw> {
  const floor = floorAfterSlippage(shownOut, slippageBps);
  if (firmOut < floor) return noRoute("worse_than_shown");
  return { ok: true, value: floor };
}
