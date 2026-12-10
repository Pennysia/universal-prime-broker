/**
 * Raptor `GET /quote` → a route (design 3.4). We always ask with `jitRouting=false` (a JIT swap
 * must be the last top-level instruction, after which our guard could not run) and our own
 * slippage, which must come back unchanged. `priceImpact` is Raptor's own percent, shown and
 * never used. A platform fee, a JIT quote or a Token-2022 transfer fee (`tokenTransfers`) is
 * refused. Absent `quoteId`, `jitRouting` and `tokenTransfers` mean "none" (spike F14).
 */
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asAddress, asMint, asRecord } from "../instruction";
import { finiteOrNull, MAX_ROUTE_HOPS, rawOf, routeHash } from "../route";

export interface RaptorQuote {
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  providerImpactPct: number | null;
  routeHash: string;
  /** The quote exactly as received: sent back unchanged to /swap-instructions. Server-only. */
  quoteResponse: Record<string, unknown>;
}

export type RaptorQuoteParse =
  | { ok: true; quote: RaptorQuote }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): RaptorQuoteParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});

/** The /quote query for a request (jitRouting off, at most two hops). */
export function raptorQuoteUrl(base: string, request: QuoteRequest): URL {
  const url = new URL("/quote", base);
  url.search = new URLSearchParams({
    inputMint: request.sell,
    outputMint: request.buy,
    amount: request.amount.toString(),
    slippageBps: String(request.slippageBps),
    jitRouting: "false",
    // Longer routes did not fit a guarded transaction (raptor/NOTES.md).
    maxHops: "2",
  }).toString();
  return url;
}

function parseHops(value: unknown): { hops: RouteHop[]; keys: string[] } | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROUTE_HOPS) return null;
  const hops: RouteHop[] = [];
  const keys: string[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const program = asAddress(step?.["programId"]);
    const pool = asAddress(step?.["pool"]);
    const inMint = asMint(step?.["inputMint"]);
    const outMint = asMint(step?.["outputMint"]);
    const dex = step?.["dex"];
    const percent = step?.["percent"];
    if (program === null || pool === null || inMint === null || outMint === null) return null;
    if (typeof dex !== "string" || typeof percent !== "number" || !Number.isInteger(percent)) {
      return null;
    }
    if (percent < 1 || percent > 100) return null;
    const text = dex.trim();
    const venue = /^[\w .:/()+-]{1,40}$/.test(text)
      ? text
      : `${pool.slice(0, 4)}…${pool.slice(-4)}`;
    hops.push({ venue, inMint, outMint, shareBps: percent * 100 });
    keys.push(`${pool}:${inMint}:${outMint}:${percent}`);
  }
  return { hops, keys };
}

export function parseRaptorQuote(json: unknown, request: QuoteRequest): RaptorQuoteParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (body["jitRouting"] !== undefined && body["jitRouting"] !== false) return bad("jit_routing");
  if (body["tokenTransfers"] !== undefined && body["tokenTransfers"] !== null) {
    return bad("token_transfers");
  }
  const quoteId = body["quoteId"];
  if (quoteId !== undefined && typeof quoteId !== "string") return bad("quote_id");
  const out = rawOf(body["amountOut"]);
  const providerMin = rawOf(body["minAmountOut"]);
  if (out === null || providerMin === null) return bad("amounts");
  const fee = asRecord(body["platformFee"]);
  if (body["platformFee"] !== undefined && body["platformFee"] !== null && fee === null) {
    return bad("platform_fee");
  }
  const echo = checkEcho(request, {
    inMint: body["inputMint"],
    outMint: body["outputMint"],
    amountIn: body["amountIn"],
    out,
    providerMin,
    slippageBps: body["slippageBps"],
    platformFeeBps: [fee?.["feeBps"], fee?.["chargeBps"]],
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  const hops = parseHops(body["routePlan"]);
  if (hops === null) return bad("route_plan");
  return {
    ok: true,
    quote: {
      out,
      providerMin,
      route: hops.hops,
      providerImpactPct: finiteOrNull(body["priceImpact"]),
      routeHash: routeHash("raptor", hops.keys),
      quoteResponse: body,
    },
  };
}
