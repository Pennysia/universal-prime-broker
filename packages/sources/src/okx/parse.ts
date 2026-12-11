/**
 * OKX DEX v6 `/aggregator/quote` and `/aggregator/swap-instruction` parser (okx/NOTES.md).
 * All token amounts are read as exact bigints from canonical decimal strings (never through
 * Number). Setup, cleanup and compute-budget instructions are discarded; exactly one allowlisted
 * swap instruction is kept, signed by the taker alone, targeting the taker's ATAs with zero
 * platform/integrator fees and no honeypot or tax tokens.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asAddress, asMint, asRecord, onlyTakerSigns, parseIx, startsWith } from "../instruction";
import { venueLabel } from "../labels";
import {
  finiteOrNull,
  MAX_LOOKUP_TABLES,
  MAX_ROUTE_HOPS,
  rawOf,
  routeHash,
  shareBps,
} from "../route";
import {
  OKX_ALLOWED_SWAPS,
  OKX_DISCARDABLE_PROGRAMS,
  OKX_DISCARDABLE_ROUTER_DISCS,
  OKX_ROUTER_PROGRAM,
  OKX_SOLANA_CHAIN_INDEX,
  type OkxSwapSpec,
} from "./program";
import { checkOkxRouteGraph } from "./route-check";
import { checkOkxSwapInstruction } from "./swap-data";

export interface OkxQuote {
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  providerImpactPct: number | null;
  routeHash: string;
}

export interface OkxBuild extends OkxQuote {
  swap: Ix;
  lookupTables: Address[];
}

export type OkxQuoteParse =
  | { ok: true; quote: OkxQuote }
  | { ok: false; status: ProviderFailure; reason: string };

export type OkxBuildParse =
  | { ok: true; build: OkxBuild }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): { ok: false; status: ProviderFailure; reason: string } => ({
  ok: false,
  status: "invalid_response",
  reason,
});

/** Percent string (`"100"`, `"0.5"`, `"0.01"`) → exact bps integer, or null if invalid/sub-bp. */
export function percentToBps(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,3})(?:\.(\d{1,9}))?$/.exec(value.trim());
  if (match === null) return null;
  const whole = match[1] ?? "";
  const fracRaw = match[2] ?? "";
  const frac = fracRaw.padEnd(2, "0");
  if (/[1-9]/.test(frac.slice(2))) return null;
  const bps = Number.parseInt(whole, 10) * 100 + Number.parseInt(frac.slice(0, 2), 10);
  return bps >= 0 && bps <= 10_000 ? bps : null;
}

/** Slippage in bps (0..9999) → OKX's percent string (50 → `"0.5"`), or null out of range. */
export function bpsToPercent(bps: number): string | null {
  if (!Number.isInteger(bps) || bps < 0 || bps >= 10_000) return null;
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
  if (token["isHoneyPot"] === true) return true;
  if (token["isHoneyPot"] !== undefined && typeof token["isHoneyPot"] !== "boolean") return true;
  const tax = token["taxRate"];
  if (tax === undefined || tax === null) return false;
  return typeof tax !== "string" || !/^0(\.0+)?$/.test(tax.trim());
}

function parseHops(value: unknown): { hops: RouteHop[]; keys: string[] } | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROUTE_HOPS) return null;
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
    const venue = venueLabel({ program: null, label: dexName, pool: OKX_ROUTER_PROGRAM });
    hops.push({ venue, inMint, outMint, shareBps: bps });
    keys.push(`${venue}:${inMint}:${outMint}:${bps}`);
  }
  return { hops, keys };
}

function parseRouterResult(
  json: unknown,
  request: QuoteRequest,
  stated?: { providerMin: Raw; slippageBps: number | null },
): OkxQuoteParse {
  const r = asRecord(json);
  if (r === null) return bad("router_result");
  if (r["chainIndex"] !== OKX_SOLANA_CHAIN_INDEX) return bad("chain_mismatch");
  if (r["swapMode"] !== "exactIn") return bad("swap_mode");
  if (isUnsafeToken(r["fromToken"]) || isUnsafeToken(r["toToken"])) return bad("unsafe_token");
  const fromMint = asMint(asRecord(r["fromToken"])?.["tokenContractAddress"]);
  const toMint = asMint(asRecord(r["toToken"])?.["tokenContractAddress"]);
  const amountIn = rawOf(r["fromTokenAmount"]);
  const out = rawOf(r["toTokenAmount"]);
  if (amountIn === null || out === null) return bad("amounts");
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
  const hops = parseHops(r["dexRouterList"]);
  if (hops === null) return bad("route_plan");
  const graphError = checkOkxRouteGraph(hops.hops, request.sell, request.buy);
  if (graphError !== null) return bad(graphError);
  return {
    ok: true,
    quote: {
      out,
      providerMin,
      route: hops.hops,
      providerImpactPct: finiteOrNull(r["priceImpactPercent"]),
      routeHash: routeHash("okx", hops.keys),
    },
  };
}

function extractSwap(
  list: unknown,
  taker: Address,
): { ok: true; swap: Ix; spec: OkxSwapSpec } | { ok: false; reason: string } {
  if (!Array.isArray(list) || list.length === 0 || list.length > 64) {
    return { ok: false, reason: "instruction_list" };
  }
  let found: { swap: Ix; spec: OkxSwapSpec } | null = null;
  for (const item of list) {
    const ix = parseIx(item);
    if (ix === null) return { ok: false, reason: "malformed_instruction" };
    if (!onlyTakerSigns(ix, taker)) return { ok: false, reason: "extra_signer" };
    if (OKX_DISCARDABLE_PROGRAMS.has(ix.programAddress)) continue;
    if (ix.programAddress !== OKX_ROUTER_PROGRAM) {
      return { ok: false, reason: "unexpected_program" };
    }
    if (OKX_DISCARDABLE_ROUTER_DISCS.some((d) => startsWith(ix.data, d))) continue;
    const spec = OKX_ALLOWED_SWAPS.find((s) => startsWith(ix.data, s.bytes));
    if (spec === undefined) return { ok: false, reason: "disallowed_discriminator" };
    if (found !== null) return { ok: false, reason: "multiple_swaps" };
    found = { swap: ix, spec };
  }
  return found === null ? { ok: false, reason: "missing_swap" } : { ok: true, ...found };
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

/** Parses `GET /api/v6/dex/aggregator/quote` (`{ code: "0", data: [routerResult] }`). */
export function parseOkxQuote(json: unknown, request: QuoteRequest): OkxQuoteParse {
  const body = asRecord(json);
  if (body === null || body["code"] !== "0") return bad("envelope");
  const data = body["data"];
  if (!Array.isArray(data) || data.length === 0) return bad("missing_data");
  return parseRouterResult(data[0], request);
}

/** Parses `GET /api/v6/dex/aggregator/swap-instruction` (`{ code: "0", data: { ... } }`). */
export function parseOkxSwapInstruction(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
): OkxBuildParse {
  const body = asRecord(json);
  if (body === null || body["code"] !== "0") return bad("envelope");
  const data = asRecord(body["data"]);
  if (data === null) return bad("missing_data");
  const tx = asRecord(data["tx"]);
  if (tx === null) return bad("missing_tx");
  if (tx["from"] !== accounts.taker) return bad("tx_from");
  if (tx["to"] !== OKX_ROUTER_PROGRAM) return bad("tx_to");
  const providerMin = rawOf(tx["minReceiveAmount"]);
  if (providerMin === null) return bad("min_amount");
  const routed = parseRouterResult(data["routerResult"], request, {
    providerMin,
    slippageBps: percentToBps(tx["slippagePercent"]),
  });
  if (!routed.ok) return routed;
  const extracted = extractSwap(data["instructionLists"], accounts.taker);
  if (!extracted.ok) return bad(extracted.reason);
  const refused = checkOkxSwapInstruction(
    extracted.swap,
    extracted.spec,
    request,
    accounts,
    routed.quote.out,
  );
  if (refused !== null) return bad(refused);
  const lookupTables = parseLookupTables(data["addressLookupTableAccount"]);
  if (lookupTables === null) return bad("lookup_tables");
  return {
    ok: true,
    build: { ...routed.quote, providerMin, swap: extracted.swap, lookupTables },
  };
}
