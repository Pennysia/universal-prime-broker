/**
 * Strict parser for Sunrise `POST /v1/quotes` responses (sunrise/NOTES.md).
 * Picks the highest-output valid atomic route (`jupiter`, `titan`, `dflow`), validates bigint
 * amounts, token echo, slippage tolerance, and ISO-8601 expiry, and refuses platform/integrator
 * fees, zero outputs, or non-atomic routes (`rfq-fill`).
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { type Mint, type Raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { ProviderId, QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { WSOL_MINT } from "@upb/solana/constants";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { rawOf, routeHash } from "../route";
import {
  SUNRISE_ATOMIC_ROUTES,
  SUNRISE_MAX_QUOTES,
  SUNRISE_MAX_TTL_MS,
  SUNRISE_NATIVE_SOL,
} from "./program";

const SUNRISE_ID = "sunrise" as ProviderId; // Wired into ProviderId union by lead
const PRINTABLE_ID = /^[!-~]{1,256}$/;

const FORBIDDEN_FEE_KEYS = [
  "integratorFee",
  "integratorFeeBps",
  "platformFee",
  "platformFeeBps",
  "feeBps",
] as const;

export interface SunriseQuote {
  quoteId: string;
  routeName: string;
  routerName: string;
  routerProgram: Address;
  providerRequestId: string | null;
  out: Raw;
  providerMin: Raw;
  slippageBps: number;
  route: RouteHop[];
  routeHash: string;
  expiresAt: UnixMs | null;
  unsignedTransaction: string | null;
}

export type SunriseParse =
  | { ok: true; quote: SunriseQuote }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): SunriseParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});

function normalizeToken(value: unknown, expected: Mint): unknown {
  if (typeof value !== "string") return value;
  if (expected === WSOL_MINT && value === SUNRISE_NATIVE_SOL) return WSOL_MINT;
  return value;
}

function hasForbiddenFee(record: Record<string, unknown>): boolean {
  for (const key of FORBIDDEN_FEE_KEYS) {
    const value = record[key];
    if (value === undefined || value === null || value === 0 || value === "0") continue;
    return true;
  }
  return false;
}

function parseSingleQuote(item: unknown, request: QuoteRequest, nowMs: number): SunriseParse {
  const q = asRecord(item);
  if (q === null) return bad("quote_not_object");

  const routeName = q["routeName"];
  if (typeof routeName !== "string" || !PRINTABLE_ID.test(routeName)) return bad("route_name");
  const router = SUNRISE_ATOMIC_ROUTES.get(routeName);
  if (router === undefined) {
    return { ok: false, status: "no_route", reason: "non_atomic_route" };
  }

  const quoteId = q["quoteId"];
  if (typeof quoteId !== "string" || !PRINTABLE_ID.test(quoteId)) return bad("quote_id");

  const reqIdRaw = q["providerRequestId"];
  let providerRequestId: string | null = null;
  if (reqIdRaw !== undefined && reqIdRaw !== null) {
    if (typeof reqIdRaw !== "string" || !PRINTABLE_ID.test(reqIdRaw)) {
      return bad("provider_request_id");
    }
    providerRequestId = reqIdRaw;
  }

  if (hasForbiddenFee(q)) return bad("platform_fee");

  const fromAmount = rawOf(q["fromAmount"]);
  const toAmount = rawOf(q["toAmount"]);
  if (fromAmount === null || toAmount === null) return bad("amounts");
  if (toAmount === 0n) return { ok: false, status: "no_route", reason: "zero_out" };

  const slippageBps = q["slippageBps"];
  if (
    typeof slippageBps !== "number" ||
    !Number.isInteger(slippageBps) ||
    slippageBps < 0 ||
    slippageBps >= 10_000
  ) {
    return bad("slippage_bps");
  }
  if (slippageBps > request.slippageBps) return bad("slippage_too_loose");

  const providerMin = floorAfterSlippage(toAmount, slippageBps);
  const echo = checkEcho(request, {
    inMint: normalizeToken(q["fromToken"], request.sell),
    outMint: normalizeToken(q["toToken"], request.buy),
    amountIn: fromAmount,
    out: toAmount,
    providerMin,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };

  let expiresAt: UnixMs | null = null;
  const expRaw = q["expiresAt"];
  if (expRaw !== undefined && expRaw !== null) {
    const ms = typeof expRaw === "string" ? Date.parse(expRaw) : Number.NaN;
    if (!Number.isFinite(ms)) return bad("expires_at");
    if (ms <= nowMs) return { ok: false, status: "no_route", reason: "expired" };
    expiresAt = unixMs(Math.min(ms, nowMs + SUNRISE_MAX_TTL_MS));
  }

  const txRaw = q["unsignedTransaction"];
  let unsignedTransaction: string | null = null;
  if (txRaw !== undefined && txRaw !== null) {
    if (typeof txRaw !== "string" || txRaw === "") return bad("unsigned_transaction");
    unsignedTransaction = txRaw;
  }

  const route: RouteHop[] = [
    { venue: router.name, inMint: request.sell, outMint: request.buy, shareBps: 10_000 },
  ];

  return {
    ok: true,
    quote: {
      quoteId,
      routeName,
      routerName: router.name,
      routerProgram: router.program,
      providerRequestId,
      out: toAmount,
      providerMin,
      slippageBps,
      route,
      routeHash: routeHash(SUNRISE_ID, [routeName, request.sell, request.buy]),
      expiresAt,
      unsignedTransaction,
    },
  };
}

/** Parses `POST /v1/quotes` and selects the highest-output valid atomic route. */
export function parseSunriseQuotes(
  json: unknown,
  request: QuoteRequest,
  nowMs: number,
): SunriseParse {
  const body = asRecord(json);
  const data = asRecord(body?.["data"]);
  if (body === null || body["success"] !== true || data === null) return bad("envelope");

  const quotes = data["quotes"];
  if (!Array.isArray(quotes) || quotes.length > SUNRISE_MAX_QUOTES) return bad("quotes_array");

  let best: SunriseQuote | null = null;
  let firstError: Extract<SunriseParse, { ok: false }> | null = null;
  for (const item of quotes) {
    const parsed = parseSingleQuote(item, request, nowMs);
    if (!parsed.ok) {
      firstError ??= parsed;
      continue;
    }
    if (best === null || parsed.quote.out > best.out) best = parsed.quote;
  }
  if (best !== null) return { ok: true, quote: best };
  if (firstError !== null) return firstError;
  return { ok: false, status: "no_route", reason: "no_quotes" };
}
