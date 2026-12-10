/**
 * Raydium `GET /compute/swap-base-in` → a route (design 3.4). Logical errors come back as HTTP
 * 200 with `success: false` and a `msg` code: `ROUTE_NOT_FOUND` is `no_route`, any other code
 * is a request we got wrong. The quote must echo our mints, amount
 * and slippage, spend exactly our amount (`actualInputAmount`, else a transfer fee) and route
 * nothing to a referrer. Only one-hop routes are accepted: a second hop passes through the
 * taker's own account for the middle mint, a wallet-owned token account outside our guards
 * that the composer does not open. `priceImpactPct` is Raydium's own percent, shown, never
 * used. The whole envelope is kept server-side: the transaction endpoint wants it back as is.
 */
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asAddress, asMint, asRecord } from "../instruction";
import { finiteOrNull, rawOf, routeHash } from "../route";

/** Raydium routes only its own pools; the pool's program is not stated at quote time. */
export const RAYDIUM_VENUE = "Raydium";
const NO_ROUTE_CODES = new Set(["ROUTE_NOT_FOUND"]);

export interface RaydiumCompute {
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  providerImpactPct: number | null;
  routeHash: string;
  /** The compute response exactly as received: sent back as `swapResponse`. Server-only. */
  envelope: Record<string, unknown>;
}

export type RaydiumComputeParse =
  | { ok: true; compute: RaydiumCompute }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): RaydiumComputeParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});

/** The compute query for a request (v0 transactions; `txVersion` is required). */
export function raydiumComputeUrl(base: string, request: QuoteRequest): URL {
  const url = new URL("/compute/swap-base-in", base);
  url.search = new URLSearchParams({
    inputMint: request.sell,
    outputMint: request.buy,
    amount: request.amount.toString(),
    slippageBps: String(request.slippageBps),
    txVersion: "V0",
  }).toString();
  return url;
}

/** A logical error: its code when it is one, for logs. */
function failure(body: Record<string, unknown>): RaydiumComputeParse {
  const msg = body["msg"];
  const code = typeof msg === "string" && /^[A-Z_]{1,40}$/.test(msg) ? msg : "unknown";
  if (NO_ROUTE_CODES.has(code)) return { ok: false, status: "no_route", reason: code };
  return bad(`msg_${code}`);
}

export function parseRaydiumCompute(json: unknown, request: QuoteRequest): RaydiumComputeParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (body["success"] === false) return failure(body);
  if (body["success"] !== true || body["version"] !== "V1") return bad("envelope");
  const data = asRecord(body["data"]);
  if (data === null) return bad("data");
  if (data["swapType"] !== "BaseIn") return bad("swap_type");
  const out = rawOf(data["outputAmount"]);
  const providerMin = rawOf(data["otherAmountThreshold"]);
  if (out === null || providerMin === null) return bad("amounts");
  const actual = data["actualInputAmount"];
  if (actual !== undefined && actual !== data["inputAmount"]) return bad("transfer_fee");
  const referrer = data["referrerAmount"];
  if (referrer !== undefined && referrer !== null && referrer !== "0") return bad("referrer_fee");
  const echo = checkEcho(request, {
    inMint: data["inputMint"],
    outMint: data["outputMint"],
    amountIn: data["inputAmount"],
    out,
    providerMin,
    slippageBps: data["slippageBps"],
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };

  const plan = data["routePlan"];
  if (!Array.isArray(plan) || plan.length === 0) return bad("route_plan");
  if (plan.length > 1) return { ok: false, status: "no_route", reason: "multi_hop" };
  const step = asRecord(plan[0]);
  const pool = asAddress(step?.["poolId"]);
  const inMint = asMint(step?.["inputMint"]);
  const outMint = asMint(step?.["outputMint"]);
  if (pool === null || inMint !== request.sell || outMint !== request.buy) return bad("route_plan");
  return {
    ok: true,
    compute: {
      out,
      providerMin,
      route: [{ venue: RAYDIUM_VENUE, inMint, outMint, shareBps: 10_000 }],
      providerImpactPct: finiteOrNull(data["priceImpactPct"]),
      routeHash: routeHash("raydium", [`${pool}:${inMint}:${outMint}`]),
      envelope: body,
    },
  };
}
