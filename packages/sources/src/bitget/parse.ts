/**
 * Bitget Wallet Instruction Mode (`/bgw-pro/swapx/pro/quote` and `/swap`) parser
 * (bitget/NOTES.md). Token amounts are read strictly as exact bigints from canonical decimal
 * strings (never through Number); `amountUnit: "wei"` must be echoed. Setup, cleanup and
 * compute-budget instructions are discarded; exactly one allowlisted router swap instruction
 * is kept, signed by the taker alone, with zero platform/integrator fees and no sponsor.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { isUnsafeInteger, parseJsonExact } from "@upb/solana/json";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import type { ProviderFailure } from "../http-source";
import { asAddress, asRecord, onlyTakerSigns, parseIx, readU16, startsWith } from "../instruction";
import { venueLabel } from "../labels";
import { MAX_LOOKUP_TABLES, rawOf, routeHash } from "../route";
import { checkBgwInstructionFees } from "./bgw-fees";
import {
  BITGET_AGGREGATOR_PROGRAM,
  BITGET_ALLOWED_SWAPS,
  BITGET_DISCARDABLE_PROGRAMS,
  BITGET_SWAP_PROGRAM,
  type BitgetSwapSpec,
  JUP_ROUTE_DATA,
  JUP_SHARED_DATA,
} from "./program";
import { checkBitgetQuoteRoute, checkBitgetSwapRoute } from "./route-check";

const MARKET_RE = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_INSTRUCTIONS = 64;
const MAX_CU_HINT = 1_400_000;
const ZERO_DECIMAL_RE = /^0(?:\.0+)?$/;

export interface BitgetQuote {
  readonly out: Raw;
  readonly providerMin: Raw;
  readonly market: string;
  readonly route: RouteHop[];
  readonly providerImpactPct: null;
  readonly routeHash: string;
}

export interface BitgetBuild extends BitgetQuote {
  readonly swap: Ix;
  readonly spec: BitgetSwapSpec;
  readonly lookupTables: Address[];
  readonly cuHint: number | null;
}

export type BitgetQuoteParse =
  | { readonly ok: true; readonly quote: BitgetQuote }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

export type BitgetBuildParse =
  | { readonly ok: true; readonly build: BitgetBuild }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

const bad = (reason: string): { ok: false; status: ProviderFailure; reason: string } => ({
  ok: false,
  status: "invalid_response",
  reason,
});

/** Exact JSON parser for Bitget responses so integers above 2^53 never pass through Number. */
export function parseBitgetJson(text: string): unknown {
  return parseJsonExact(text);
}

/** Slippage in bps (0..9999) → numeric percent for Bitget `/swap` (50 → 0.5), or null. */
export function bpsToPercentNumber(bps: number): number | null {
  if (!Number.isInteger(bps) || bps < 0 || bps >= 10_000) return null;
  const whole = Math.floor(bps / 100);
  const frac = String(bps % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  const text = frac === "" ? String(whole) : `${whole}.${frac}`;
  return Number.parseFloat(text);
}

/** Strictly reads a canonical raw amount string (never via JS Number). */
export function rawAmountOf(value: unknown): Raw | null {
  if (typeof value !== "string") return null;
  return rawOf(value);
}

function isZeroOrAbsent(value: unknown): boolean {
  if (value === undefined || value === null || value === 0 || value === 0n) return true;
  if (typeof value === "string") return value.trim() === "" || ZERO_DECIMAL_RE.test(value.trim());
  return false;
}

/** Refuses any non-zero platform/integrator fee or fee recipient echoed in the response. */
export function checkNoFeeFields(data: Record<string, unknown>): string | null {
  if (data["feeRecipientEnabled"] === true) return "fee_recipient";
  const recipient = data["feeRecipientAddress"];
  if (recipient !== undefined && recipient !== null && recipient !== "") return "fee_recipient";
  if (!isZeroOrAbsent(data["feeRate"]) || !isZeroOrAbsent(data["feeDueAmount"])) {
    return "platform_fee";
  }
  if (data["swapFee"] !== undefined && data["swapFee"] !== null) {
    const sf = asRecord(data["swapFee"]);
    if (sf === null || !isZeroOrAbsent(sf["feeRate"]) || !isZeroOrAbsent(sf["feeDueAmount"])) {
      return "platform_fee";
    }
  }
  if (data["fee"] !== undefined && data["fee"] !== null) {
    const f = asRecord(data["fee"]);
    if (f === null || !isZeroOrAbsent(f["totalAmountInUsd"])) return "platform_fee";
    if (f["platformFee"] !== undefined && f["platformFee"] !== null) {
      const pf = asRecord(f["platformFee"]);
      if (pf === null || !isZeroOrAbsent(pf["amountInUsd"])) return "platform_fee";
    }
  }
  return null;
}

/** Refuses any fee payer, sponsor, executor, or sender/recipient other than the taker. */
export function checkNoSponsorFields(data: Record<string, unknown>, taker: Address): string | null {
  for (const key of ["feePayer", "executorAddress", "fromAddress", "toAddress", "from"]) {
    const value = data[key];
    if (value !== undefined && value !== null && value !== "" && value !== taker) {
      return "sponsor_or_recipient";
    }
  }
  return null;
}

function envelopeData(json: unknown): Record<string, unknown> | null {
  const body = asRecord(json);
  if (body === null || body["status"] !== 0) return null;
  const errCode = body["error_code"];
  return errCode === undefined || errCode === null || errCode === 0 ? asRecord(body["data"]) : null;
}

function parseMarket(value: unknown): string | null {
  return typeof value === "string" && MARKET_RE.test(value) ? value : null;
}

function checkSwapFeesAndSigners(swap: Ix, spec: BitgetSwapSpec, taker: Address): string | null {
  if (swap.accounts.length < spec.minAccounts) return "swap_accounts";
  if (swap.data.length < spec.minDataLength) return "swap_data";
  for (const idx of spec.signerIndices) {
    const acct = swap.accounts[idx];
    if (acct?.address !== taker || !acct.role.endsWith("s")) return "swap_signer";
  }
  if (
    spec.optionalFeeAccountIndex !== null &&
    swap.accounts[spec.optionalFeeAccountIndex]?.address !== spec.program
  ) {
    return "fee_recipient";
  }
  if (spec.kind === "jup_shared_v2" || spec.kind === "jup_route_v2") {
    const off = spec.kind === "jup_shared_v2" ? JUP_SHARED_DATA : JUP_ROUTE_DATA;
    if (readU16(swap.data, off.platformFeeBps) !== 0) return "platform_fee";
    if (readU16(swap.data, off.positiveSlippageBps) !== 0) return "platform_fee";
  } else {
    const bgwErr = checkBgwInstructionFees(swap.data, spec.kind);
    if (bgwErr !== null) return bgwErr;
  }
  return null;
}

function extractSwap(
  list: unknown,
  taker: Address,
): { ok: true; swap: Ix; spec: BitgetSwapSpec } | { ok: false; reason: string } {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_INSTRUCTIONS) {
    return { ok: false, reason: "instruction_list" };
  }
  let found: { swap: Ix; spec: BitgetSwapSpec } | null = null;
  for (const item of list) {
    const ix = parseIx(item);
    if (ix === null) return { ok: false, reason: "malformed_instruction" };
    if (!onlyTakerSigns(ix, taker)) return { ok: false, reason: "extra_signer" };
    if (BITGET_DISCARDABLE_PROGRAMS.has(ix.programAddress)) continue;
    if (
      ix.programAddress !== BITGET_SWAP_PROGRAM &&
      ix.programAddress !== BITGET_AGGREGATOR_PROGRAM
    ) {
      return { ok: false, reason: "unexpected_program" };
    }
    const spec = BITGET_ALLOWED_SWAPS.find(
      (s) => s.program === ix.programAddress && startsWith(ix.data, s.bytes),
    );
    if (spec === undefined) return { ok: false, reason: "disallowed_discriminator" };
    if (found !== null) return { ok: false, reason: "multiple_swaps" };
    found = { swap: ix, spec };
  }
  if (found === null) return { ok: false, reason: "missing_swap" };
  const refused = checkSwapFeesAndSigners(found.swap, found.spec, taker);
  if (refused !== null) return { ok: false, reason: refused };
  return { ok: true, ...found };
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

function parseCuHint(value: unknown): number | null | "invalid" {
  if (value === undefined || value === null) return null;
  if (isUnsafeInteger(value) || typeof value !== "number" || !Number.isInteger(value)) {
    return "invalid";
  }
  if (value <= 0 || value > MAX_CU_HINT) return "invalid";
  return value;
}

function buildRoute(market: string, request: QuoteRequest): RouteHop[] {
  const venue = venueLabel({ program: null, label: market, pool: BITGET_AGGREGATOR_PROGRAM });
  return [{ venue, inMint: request.sell, outMint: request.buy, shareBps: 10_000 }];
}

/** Parses `POST /bgw-pro/swapx/pro/quote` (`{ status: 0, data: { toAmount, amountUnit, market } }`). */
export function parseBitgetQuote(json: unknown, request: QuoteRequest): BitgetQuoteParse {
  const data = envelopeData(json);
  if (data === null) return bad("envelope");
  if (data["amountUnit"] !== "wei") return bad("amount_unit");
  const feeErr = checkNoFeeFields(data);
  if (feeErr !== null) return bad(feeErr);
  const out = rawAmountOf(data["toAmount"]);
  if (out === null) return bad("amounts");
  const market = parseMarket(data["market"]);
  if (market === null) return bad("market");
  const checked = checkBitgetQuoteRoute(data, request, out);
  if (!checked.ok) return checked;
  return {
    ok: true,
    quote: {
      out,
      providerMin: floorAfterSlippage(out, request.slippageBps),
      market,
      route: buildRoute(market, request),
      providerImpactPct: null,
      routeHash: routeHash("bitget", [market, request.sell, request.buy]),
    },
  };
}

/** Parses `POST /bgw-pro/swapx/pro/swap` for `accounts` and `expectedMarket`. */
export function parseBitgetSwap(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
  expectedMarket: string,
): BitgetBuildParse {
  const data = envelopeData(json);
  if (data === null) return bad("envelope");
  if (data["amountUnit"] !== "wei") return bad("amount_unit");
  if (data["version"] !== undefined && data["version"] !== "v0") return bad("transaction_version");
  const market = parseMarket(data["market"]);
  if (market === null || market !== expectedMarket) return bad("market_mismatch");
  const feeErr = checkNoFeeFields(data);
  if (feeErr !== null) return bad(feeErr);
  const sponsorErr = checkNoSponsorFields(data, accounts.taker);
  if (sponsorErr !== null) return bad(sponsorErr);
  const out = rawAmountOf(data["toAmount"]);
  const providerMin = rawAmountOf(data["minToAmount"]);
  if (out === null || providerMin === null) return bad("amounts");
  const extracted = extractSwap(data["instructionLists"], accounts.taker);
  if (!extracted.ok) return bad(extracted.reason);
  const checked = checkBitgetSwapRoute(
    data,
    extracted.swap,
    extracted.spec,
    request,
    accounts,
    out,
    providerMin,
  );
  if (!checked.ok) return checked;
  const lookupTables = parseLookupTables(data["addressLookupTableAccount"]);
  if (lookupTables === null) return bad("lookup_tables");
  const cuHint = parseCuHint(data["computeUnits"]);
  if (cuHint === "invalid") return bad("compute_units");
  return {
    ok: true,
    build: {
      out,
      providerMin,
      market,
      route: buildRoute(market, request),
      providerImpactPct: null,
      routeHash: routeHash("bitget", [market, request.sell, request.buy]),
      swap: extracted.swap,
      spec: extracted.spec,
      lookupTables,
      cuHint,
    },
  };
}
