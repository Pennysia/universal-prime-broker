/**
 * Strict parser for JupiterZ `GET /swap/v2/jupiterz/order` responses (jupiterz/NOTES.md).
 * All token amounts are parsed as exact `bigint` (`Raw`); non-firm ranges, zero outputs,
 * mismatched mints/amounts, expired quotes, and any platform fee fields are refused.
 */
import { type Raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { ProviderId, QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { rawOf, routeHash } from "../route";
import { JUPITERZ_MAX_LIFETIME_SEC } from "./program";

const JUPITERZ_ID = "jupiterz" as ProviderId; // Wired into ProviderId union by lead
const ORDER_ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAKER_NAME = /^[\w .:/()+-]{1,40}$/;

const FORBIDDEN_FEE_KEYS = [
  "platformFee",
  "platformFeeBps",
  "feeBps",
  "feeAmount",
  "integratorFee",
  "integratorFeeBps",
] as const;

export interface JupiterzOrder {
  requestId: string;
  quoteId: string;
  maker: string;
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  routeHash: string;
  transaction: string | null;
  expiresAt: UnixMs | null;
  error: string | null;
}

export type JupiterzParse =
  | { ok: true; order: JupiterzOrder }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): JupiterzParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});

function hasForbiddenFee(body: Record<string, unknown>, info: Record<string, unknown>): boolean {
  for (const container of [body, info]) {
    for (const key of FORBIDDEN_FEE_KEYS) {
      const value = container[key];
      if (value === undefined || value === null || value === 0 || value === "0") continue;
      return true;
    }
  }
  return false;
}

function parseExpireAt(
  value: unknown,
  nowMs: number,
): { ok: true; expiresAt: UnixMs | null } | { ok: false; reason: string } {
  if (value === undefined || value === null) return { ok: true, expiresAt: null };
  let sec: number;
  if (typeof value === "string" && /^\d{9,11}$/.test(value)) {
    sec = Number.parseInt(value, 10);
  } else if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 100_000_000 &&
    value <= 4_000_000_000
  ) {
    sec = value;
  } else {
    return { ok: false, reason: "expire_at" };
  }
  const ms = sec * 1_000;
  if (ms <= nowMs) return { ok: false, reason: "expired" };
  if (ms > nowMs + JUPITERZ_MAX_LIFETIME_SEC * 1_000)
    return { ok: false, reason: "expire_too_far" };
  return { ok: true, expiresAt: unixMs(ms) };
}

function makerLabel(body: Record<string, unknown>): string {
  const provider = body["provider"];
  if (typeof provider === "string" && MAKER_NAME.test(provider.trim())) return provider.trim();
  const maker = body["maker"];
  if (typeof maker === "string" && MAKER_NAME.test(maker.trim())) return maker.trim();
  return "JupiterZ MM";
}

export function parseJupiterzOrder(
  json: unknown,
  request: QuoteRequest,
  nowMs: number,
): JupiterzParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");

  const requestId = body["requestId"];
  const quoteId = body["quoteId"];
  if (
    typeof requestId !== "string" ||
    !ORDER_ID.test(requestId) ||
    typeof quoteId !== "string" ||
    !ORDER_ID.test(quoteId)
  ) {
    return bad("order_ids");
  }

  const info = asRecord(body["orderInfo"]);
  const input = asRecord(info?.["input"]);
  const output = asRecord(info?.["output"]);
  if (info === null || input === null || output === null) return bad("order_info");

  if (hasForbiddenFee(body, info)) return bad("platform_fee");

  const inAmount = rawOf(input["startAmount"]);
  const outStart = rawOf(output["startAmount"]);
  const outEnd = rawOf(output["endAmount"]);
  if (inAmount === null || outStart === null || outEnd === null) return bad("amounts");
  // Firm RFQ requires startAmount === endAmount (no range or Dutch auction drift).
  if (outStart !== outEnd) return bad("not_firm_amount");
  if (outEnd === 0n) return { ok: false, status: "no_route", reason: "zero_out" };

  // Validate echoed mints whenever present on the payload.
  const inMint = body["inputMint"] ?? input["token"] ?? request.sell;
  const outMint = body["outputMint"] ?? output["token"] ?? request.buy;

  const echo = checkEcho(request, {
    inMint,
    outMint,
    amountIn: inAmount,
    out: outEnd,
    providerMin: outEnd,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };

  const exp = parseExpireAt(body["expireAt"], nowMs);
  if (!exp.ok) {
    return exp.reason === "expired"
      ? { ok: false, status: "no_route", reason: exp.reason }
      : bad(exp.reason);
  }

  const txRaw = body["transaction"];
  let transaction: string | null = null;
  if (txRaw !== undefined && txRaw !== null && txRaw !== "") {
    if (typeof txRaw !== "string") return bad("transaction_type");
    transaction = txRaw;
  }

  const errRaw = body["error"];
  const error = typeof errRaw === "string" && errRaw.length > 0 ? errRaw.slice(0, 80) : null;

  const maker = makerLabel(body);
  const route: RouteHop[] = [
    { venue: maker, inMint: request.sell, outMint: request.buy, shareBps: 10_000 },
  ];

  return {
    ok: true,
    order: {
      requestId,
      quoteId,
      maker,
      out: outEnd,
      providerMin: outEnd,
      route,
      routeHash: routeHash(JUPITERZ_ID, [maker, request.sell, request.buy]),
      transaction,
      expiresAt: exp.expiresAt,
      error,
    },
  };
}
