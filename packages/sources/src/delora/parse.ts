/**
 * Strict parser for Delora `GET /v1/quotes` responses (delora/NOTES.md).
 * Parses all token amounts as exact `bigint` (`Raw`), validates same-chain Solana mints,
 * reviewed adapters (`JUPITER`, `OKX`, `DFLOW`), slippage floor, and refuses any platform fee
 * or input skim (`inputAmount !== request.amount`).
 */
import type { Address } from "@solana/kit";
import type { Mint, Raw } from "@upb/core/model/amount";
import type { ProviderId, QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { SYSTEM_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { rawOf, routeHash } from "../route";
import { DELORA_ROUTERS, DELORA_SOLANA_CHAIN_ID } from "./program";

const DELORA_ID = "delora" as ProviderId; // Wired into ProviderId union by lead

const FORBIDDEN_FEE_KEYS = [
  "feeBps",
  "platformFeeBps",
  "platformFee",
  "integratorFeeBps",
  "integratorFee",
  "feeAmount",
] as const;

export interface DeloraQuote {
  adapter: string;
  routerName: string;
  routerProgram: Address;
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  routeHash: string;
  transaction: string | null;
}

export type DeloraParse =
  | { ok: true; quote: DeloraQuote }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): DeloraParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});

function normalizeToken(value: unknown, expected: Mint): unknown {
  if (typeof value !== "string") return value;
  if (expected === WSOL_MINT && value === (SYSTEM_PROGRAM as string)) return WSOL_MINT;
  return value;
}

function hasForbiddenFee(body: Record<string, unknown>, route: Record<string, unknown>): boolean {
  for (const container of [body, route]) {
    for (const key of FORBIDDEN_FEE_KEYS) {
      const value = container[key];
      if (value === undefined || value === null || value === 0 || value === "0") continue;
      return true;
    }
  }
  return false;
}

export function parseDeloraQuote(json: unknown, request: QuoteRequest): DeloraParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");

  const er = asRecord(body["executionRoute"]);
  if (er === null) return bad("missing_execution_route");
  if (
    er["originChainId"] !== DELORA_SOLANA_CHAIN_ID ||
    er["destinationChainId"] !== DELORA_SOLANA_CHAIN_ID
  ) {
    return bad("chain_mismatch");
  }

  const adapter = body["adapter"];
  if (typeof adapter !== "string" || adapter === "") return bad("missing_adapter");
  const router = DELORA_ROUTERS.get(adapter);
  if (router === undefined) {
    return { ok: false, status: "no_route", reason: "unreviewed_adapter" };
  }

  if (hasForbiddenFee(body, er)) return bad("platform_fee");

  const inputAmount = rawOf(body["inputAmount"]);
  const out = rawOf(body["outputAmount"]);
  const providerMin = rawOf(body["minOutputAmount"]);
  if (inputAmount === null || out === null || providerMin === null) return bad("amounts");
  if (inputAmount < request.amount) return bad("platform_fee");

  const echo = checkEcho(request, {
    inMint: normalizeToken(er["originCurrency"], request.sell),
    outMint: normalizeToken(er["destinationCurrency"], request.buy),
    amountIn: inputAmount,
    out,
    providerMin,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };

  const calldata = asRecord(body["calldata"]);
  const txRaw = calldata?.["data"];
  let transaction: string | null = null;
  if (txRaw !== undefined && txRaw !== null && txRaw !== "") {
    if (typeof txRaw !== "string") return bad("transaction_type");
    transaction = txRaw;
  }

  const route: RouteHop[] = [
    { venue: router.name, inMint: request.sell, outMint: request.buy, shareBps: 10_000 },
  ];

  return {
    ok: true,
    quote: {
      adapter,
      routerName: router.name,
      routerProgram: router.program,
      out,
      providerMin,
      route,
      routeHash: routeHash(DELORA_ID, [adapter, request.sell, request.buy]),
      transaction,
    },
  };
}
