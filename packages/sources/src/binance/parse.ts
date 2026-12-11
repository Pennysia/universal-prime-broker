/**
 * Binance Wallet Web3 Trading API `/quote` and `/swap-instruction` parser (binance/NOTES.md).
 * All token amounts are read as exact bigints from canonical strings or exact-JSON bigints
 * (never through Number). Setup, cleanup and compute-budget instructions are validated and
 * discarded (instruction.ts); exactly one `SwapWithPositiveSlippageV4` (0x11) instruction is
 * kept, signed by the taker alone, with zero fees, no sponsors, and no tax/honeypot tokens.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { type Raw, raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { isUnsafeInteger, parseJsonExact } from "@upb/solana/json";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asAddress, asMint, asRecord } from "../instruction";
import { venueLabel } from "../labels";
import {
  finiteOrNull,
  MAX_LOOKUP_TABLES,
  MAX_ROUTE_HOPS,
  rawOf,
  routeHash,
  shareBps,
} from "../route";
import { extractBinanceSwap } from "./instruction";
import { BINANCE_ROUTER_PROGRAM, BINANCE_SOLANA_CHAIN_ID } from "./program";
import { checkBinanceRouteGraph, checkBinanceSwapInstruction } from "./route";

const U64_MAX = (1n << 64n) - 1n;
const MAX_ROUTES = 16;
const VENDOR_NAME = /^[A-Za-z0-9 ._()+-]{1,48}$/;
const QUOTE_ID = /^[A-Za-z0-9_-]{8,128}$/;

export interface BinanceQuote {
  out: Raw;
  providerMin: Raw;
  vendorName: string;
  quoteId: string;
  route: RouteHop[];
  providerImpactPct: number | null;
  routeHash: string;
}

export interface BinanceBuild extends Omit<BinanceQuote, "quoteId"> {
  swap: Ix;
  lookupTables: Address[];
}

export type BinanceQuoteParse =
  | { ok: true; quote: BinanceQuote }
  | { ok: false; status: ProviderFailure; reason: string };

export type BinanceBuildParse =
  | { ok: true; build: BinanceBuild }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): { ok: false; status: ProviderFailure; reason: string } => ({
  ok: false,
  status: "invalid_response",
  reason,
});

/** Exact JSON parser preserving >2^53 integers as bigint from JSON source text. */
export function parseBinanceJson(text: string): unknown {
  return parseJsonExact(text);
}

/** Exact u64 amount from a canonical decimal string or exact-JSON integer; null otherwise. */
export function rawExact(value: unknown): Raw | null {
  if (isUnsafeInteger(value)) return null;
  if (typeof value === "string") return rawOf(value);
  if (typeof value === "bigint") return value >= 0n && value <= U64_MAX ? raw(value) : null;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return raw(BigInt(value));
  }
  return null;
}

/** Percent string (`"100"`, `"0.5"`, `"0.01"`) → exact bps integer, or null if invalid/sub-bp. */
export function percentToBps(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,3})(?:\.(\d{1,9}))?$/.exec(value.trim());
  if (match === null) return null;
  const whole = match[1] ?? "";
  const frac = (match[2] ?? "").padEnd(2, "0");
  if (/[1-9]/.test(frac.slice(2))) return null;
  const bps = Number.parseInt(whole, 10) * 100 + Number.parseInt(frac.slice(0, 2), 10);
  return bps >= 0 && bps <= 10_000 ? bps : null;
}

/** Slippage in bps (0..9990, matching Solana's `[0, 99.9]`%) → percent string, or null. */
export function bpsToPercent(bps: number): string | null {
  if (!Number.isInteger(bps) || bps < 0 || bps > 9_990) return null;
  const whole = Math.floor(bps / 100);
  const frac = String(bps % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return frac === "" ? String(whole) : `${whole}.${frac}`;
}

/** True when a token object is malformed, flagged as honeypot, or carries a non-zero taxRate. */
export function isUnsafeToken(value: unknown): boolean {
  const token = asRecord(value);
  if (token === null) return true;
  if (token["isHoneyPot"] !== undefined && token["isHoneyPot"] !== false) return true;
  const tax = token["taxRate"];
  if (tax === undefined || tax === null) return false;
  return typeof tax !== "string" || !/^0(\.0+)?$/.test(tax.trim());
}

/** True when a fee value is absent, null, or zero. Any positive/unknown fee is refused. */
function isZeroFee(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return /^0(\.0+)?$/.test(value.trim());
  if (typeof value === "bigint") return value === 0n;
  return value === 0;
}

function parseHops(
  value: unknown,
  vendorName: string,
  request: QuoteRequest,
): { hops: RouteHop[]; keys: string[] } | null {
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
    const hop: RouteHop = {
      venue: vendorName,
      inMint: request.sell,
      outMint: request.buy,
      shareBps: 10_000,
    };
    return { hops: [hop], keys: [`${vendorName}:${request.sell}:${request.buy}:10000`] };
  }
  if (!Array.isArray(value) || value.length > MAX_ROUTE_HOPS) return null;
  const hops: RouteHop[] = [];
  const keys: string[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const protocol = asRecord(step?.["dexProtocol"]);
    const dexName = protocol?.["dexName"];
    const bps = shareBps(percentToBps(protocol?.["percent"]));
    if (isUnsafeToken(step?.["fromToken"]) || isUnsafeToken(step?.["toToken"])) return null;
    const inMint = asMint(asRecord(step?.["fromToken"])?.["tokenContractAddress"]);
    const outMint = asMint(asRecord(step?.["toToken"])?.["tokenContractAddress"]);
    if (typeof dexName !== "string" || dexName.trim() === "" || bps === null) return null;
    if (inMint === null || outMint === null) return null;
    const venue = venueLabel({ program: null, label: dexName, pool: BINANCE_ROUTER_PROGRAM });
    hops.push({ venue, inMint, outMint, shareBps: bps });
    keys.push(`${vendorName}:${venue}:${inMint}:${outMint}:${bps}`);
  }
  return { hops, keys };
}

type RouteOk = Omit<BinanceQuote, "quoteId">;

function parseRouteObject(
  json: unknown,
  request: QuoteRequest,
  stated?: { providerMin: Raw; slippageBps: number | null },
): ({ ok: true } & RouteOk) | { ok: false; status: ProviderFailure; reason: string } {
  const r = asRecord(json);
  if (r === null) return bad("router_result");
  if (r["binanceChainId"] !== BINANCE_SOLANA_CHAIN_ID) return bad("chain_mismatch");
  if (!isZeroFee(r["feeAmount"]) || !isZeroFee(r["platformFee"])) return bad("platform_fee");
  if (isUnsafeToken(r["fromToken"]) || isUnsafeToken(r["toToken"])) return bad("unsafe_token");
  const fromMint = asMint(asRecord(r["fromToken"])?.["tokenContractAddress"]);
  const toMint = asMint(asRecord(r["toToken"])?.["tokenContractAddress"]);
  const amountIn = rawExact(r["fromTokenAmount"]);
  const out = rawExact(r["toTokenAmount"]);
  if (amountIn === null || out === null) return bad("amounts");
  const vendorName = r["vendorName"];
  if (typeof vendorName !== "string" || !VENDOR_NAME.test(vendorName)) return bad("vendor_name");
  const providerMin = stated?.providerMin ?? floorAfterSlippage(out, request.slippageBps);
  const echo = checkEcho(request, {
    inMint: fromMint,
    outMint: toMint,
    amountIn,
    out,
    providerMin,
    ...(stated === undefined ? {} : { slippageBps: stated.slippageBps }),
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  const hops = parseHops(r["dexRouterList"], vendorName, request);
  if (hops === null) return bad("route_plan");
  const graphError = checkBinanceRouteGraph(hops.hops, request.sell, request.buy);
  if (graphError !== null) return bad(graphError);
  return {
    ok: true,
    out,
    providerMin,
    vendorName,
    route: hops.hops,
    providerImpactPct: finiteOrNull(r["priceImpactPercent"]),
    routeHash: routeHash("binance", hops.keys),
  };
}

function parseLookupTables(value: unknown): Address[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const seen = new Set<Address>();
  for (const item of value) {
    const table = asAddress(item);
    if (table === null) return null;
    seen.add(table);
  }
  return seen.size <= MAX_LOOKUP_TABLES ? [...seen] : null;
}

/** Parses `GET /build/api/v1/dex/aggregator/quote` (`{ code: 0, data: Route[] }`). */
export function parseBinanceQuote(json: unknown, request: QuoteRequest): BinanceQuoteParse {
  const body = asRecord(json);
  if (body === null || body["code"] !== 0) return bad("envelope");
  const data = body["data"];
  if (!Array.isArray(data) || data.length > MAX_ROUTES) return bad("missing_data");
  let best: BinanceQuote | null = null;
  let firstError: { ok: false; status: ProviderFailure; reason: string } | null = null;
  for (const item of data) {
    const entry = asRecord(item);
    if (entry === null || entry["executionMode"] !== "SWAP") continue;
    const parsed = parseRouteObject(entry, request);
    if (!parsed.ok) {
      firstError ??= parsed;
      continue;
    }
    const quoteId = entry["quoteId"];
    if (typeof quoteId !== "string" || !QUOTE_ID.test(quoteId)) {
      firstError ??= bad("missing_quote_id");
      continue;
    }
    if (best === null || parsed.out > best.out) {
      best = {
        out: parsed.out,
        providerMin: parsed.providerMin,
        vendorName: parsed.vendorName,
        quoteId,
        route: parsed.route,
        providerImpactPct: parsed.providerImpactPct,
        routeHash: parsed.routeHash,
      };
    }
  }
  if (best !== null) return { ok: true, quote: best };
  return firstError ?? { ok: false, status: "no_route", reason: "no_swap_route" };
}

/** Parses `GET /build/api/v1/dex/aggregator/swap-instruction` (`{ code: 0, data: { ... } }`). */
export function parseBinanceSwapInstruction(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
): BinanceBuildParse {
  const body = asRecord(json);
  if (body === null || body["code"] !== 0) return bad("envelope");
  const data = asRecord(body["data"]);
  if (data === null) return bad("missing_data");
  const tx = asRecord(data["tx"]);
  if (tx === null) return bad("missing_tx");
  if (tx["from"] !== accounts.taker) return bad("tx_from");
  if (tx["to"] !== BINANCE_ROUTER_PROGRAM) return bad("tx_to");
  if (
    tx["feePayer"] !== undefined &&
    tx["feePayer"] !== null &&
    tx["feePayer"] !== accounts.taker
  ) {
    return bad("sponsor_fee_payer");
  }
  if (!isZeroFee(tx["feeAmount"]) || !isZeroFee(tx["platformFee"])) return bad("platform_fee");
  const providerMin = rawExact(tx["minReceiveAmount"]);
  if (providerMin === null) return bad("min_amount");
  const routed = parseRouteObject(data["routerResult"], request, {
    providerMin,
    slippageBps: percentToBps(tx["slippagePercent"]),
  });
  if (!routed.ok) return routed;
  const extracted = extractBinanceSwap(data["instructionLists"], request, accounts);
  if (!extracted.ok) return bad(extracted.reason);
  const swapError = checkBinanceSwapInstruction(extracted.swap, request, accounts, routed.out);
  if (swapError !== null) return bad(swapError);
  const lookupTables = parseLookupTables(data["addressLookupTableAccount"]);
  if (lookupTables === null) return bad("lookup_tables");
  return {
    ok: true,
    build: {
      out: routed.out,
      providerMin,
      vendorName: routed.vendorName,
      route: routed.route,
      providerImpactPct: routed.providerImpactPct,
      routeHash: routed.routeHash,
      swap: extracted.swap,
      lookupTables,
    },
  };
}
