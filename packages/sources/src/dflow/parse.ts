/**
 * DFlow `GET /quote` and `POST /swap-instructions` parsers (dflow/NOTES.md). Token amounts are
 * read as exact bigints from canonical decimal strings (never through Number), and raw JSON
 * text is parsed with `parseJsonExact`. Setup, cleanup and compute-budget instructions are
 * screened for extra signers or fee/sponsor instructions and then discarded: only the single
 * allowlisted `swap` / `swap2` instruction reaches the composer.
 */
import type { Address } from "@solana/kit";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import { isUnsafeInteger, parseJsonExact } from "@upb/solana/json";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asAddress, asRecord, onlyTakerSigns, parseIx, sameKey, startsWith } from "../instruction";
import { finiteOrNull, MAX_LOOKUP_TABLES, rawOf } from "../route";
import {
  DFLOW_ALL_SWAP_DISCS,
  DFLOW_EVENT_AUTHORITY,
  DFLOW_PROGRAM,
  DFLOW_SWAP_ACCOUNTS,
} from "./program";
import { checkDflowRoute } from "./route";
import { checkDflowSwapData } from "./swap-data";

const MAX_AUX_INSTRUCTIONS = 32;

export interface DflowQuote {
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  /** DFlow's own price impact in percent (wire value is a fraction: "0.01" = 1%). */
  providerImpactPct: number | null;
  routeHash: string;
  /** The exact quote object as received, sent back verbatim to POST /swap-instructions. */
  quoteResponse: Record<string, unknown>;
}

export interface DflowSwapInstructions {
  swap: Ix;
  lookupTables: Address[];
}

type BadParse = { ok: false; status: ProviderFailure; reason: string };
export type DflowQuoteParse = { ok: true; quote: DflowQuote } | BadParse;
export type DflowInstructionsParse = { ok: true; instructions: DflowSwapInstructions } | BadParse;

const bad = (reason: string): BadParse => ({ ok: false, status: "invalid_response", reason });

function hasUnsafeInt(value: unknown, depth = 0): boolean {
  if (depth > 32) return true;
  if (isUnsafeInteger(value)) return true;
  if (Array.isArray(value)) return value.some((item) => hasUnsafeInt(item, depth + 1));
  if (typeof value === "object" && value !== null) {
    return Object.values(value).some((item) => hasUnsafeInt(item, depth + 1));
  }
  return false;
}

function isZeroFee(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  const fee = asRecord(value);
  return fee !== null && fee["feeBps"] === 0 && rawOf(fee["amount"]) === 0n;
}

function parseJsonSafe(text: string): { ok: true; json: unknown } | { ok: false } {
  try {
    return { ok: true, json: parseJsonExact(text) };
  } catch {
    return { ok: false };
  }
}

const FIXED_ACCOUNTS: readonly [number, Address][] = [
  [DFLOW_SWAP_ACCOUNTS.tokenProgram, TOKEN_PROGRAM],
  [DFLOW_SWAP_ACCOUNTS.associatedTokenProgram, ATA_PROGRAM],
  [DFLOW_SWAP_ACCOUNTS.systemProgram, SYSTEM_PROGRAM],
  [DFLOW_SWAP_ACCOUNTS.eventAuthority, DFLOW_EVENT_AUTHORITY],
  [DFLOW_SWAP_ACCOUNTS.program, DFLOW_PROGRAM],
];

/** Parses a `GET /quote` JSON payload against `request`. */
export function parseDflowQuote(json: unknown, request: QuoteRequest): DflowQuoteParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (hasUnsafeInt(body)) return bad("amount_unsafe");
  const jito = body["forJitoBundle"];
  if (jito !== undefined && jito !== null && jito !== false) return bad("for_jito_bundle");
  if (!isZeroFee(body["platformFee"])) return bad("platform_fee");
  const transferFee = body["outTransferFee"];
  if (transferFee !== undefined && transferFee !== null && rawOf(transferFee) !== 0n) {
    return bad("transfer_fee");
  }
  const out = rawOf(body["outAmount"]);
  const threshold = rawOf(body["otherAmountThreshold"]);
  const minOut = rawOf(body["minOutAmount"]);
  if (out === null || threshold === null || minOut === null) return bad("amounts");
  if (minOut !== threshold) return bad("min_out_mismatch");
  const slippage = body["slippageBps"];
  if (typeof slippage !== "number" || !Number.isInteger(slippage)) {
    return bad("slippage_mismatch");
  }
  const echo = checkEcho(request, {
    inMint: body["inputMint"],
    outMint: body["outputMint"],
    amountIn: body["inAmount"],
    out,
    providerMin: threshold,
    slippageBps: slippage,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  const route = checkDflowRoute(body["routePlan"], request, out, threshold);
  if (!route.ok) return bad(route.reason);
  const impact = finiteOrNull(body["priceImpactPct"]);
  const scaledImpact = impact === null ? null : impact * 100;
  return {
    ok: true,
    quote: {
      out,
      providerMin: threshold,
      route: route.hops,
      providerImpactPct:
        scaledImpact !== null && Number.isFinite(scaledImpact) ? scaledImpact : null,
      routeHash: route.routeHash,
      quoteResponse: body,
    },
  };
}

/** Parses raw `GET /quote` JSON source text using `parseJsonExact`. */
export function parseDflowQuoteText(text: string, request: QuoteRequest): DflowQuoteParse {
  const parsed = parseJsonSafe(text);
  return parsed.ok ? parseDflowQuote(parsed.json, request) : bad("invalid_json");
}

type AuxKind = "computeBudgetInstructions" | "setupInstructions" | "cleanupInstructions";

/** Allows SetComputeUnitLimit (tag 2, 5 B), SetComputeUnitPrice (tag 3, 9 B), SetLoadedAccountsDataSizeLimit (tag 4, 5 B). */
function isDiscardableBudget(ix: Ix): boolean {
  if (ix.programAddress !== COMPUTE_BUDGET_PROGRAM) return false;
  const tag = ix.data[0];
  return ((tag === 2 || tag === 4) && ix.data.length === 5) || (tag === 3 && ix.data.length === 9);
}

/** Allows only ATA CreateIdempotent (byte `[1]`) for the taker's own source or destination ATA. */
function isTakerIdempotentAtaCreate(
  ix: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
): boolean {
  if (ix.programAddress !== ATA_PROGRAM) return false;
  if (ix.data.length !== 1 || ix.data[0] !== 1 || ix.accounts.length !== 6) return false;
  const [payer, ata, owner, mintAcc, sys, tokenProg] = ix.accounts;
  if (payer?.address !== accounts.taker || owner?.address !== accounts.taker) return false;
  if (sys?.address !== SYSTEM_PROGRAM) return false;
  if (tokenProg?.address !== TOKEN_PROGRAM && tokenProg?.address !== TOKEN_2022_PROGRAM) {
    return false;
  }
  const forSource = ata?.address === accounts.source && sameKey(mintAcc?.address, request.sell);
  const forDest = ata?.address === accounts.destination && sameKey(mintAcc?.address, request.buy);
  return forSource || forDest;
}

function isAllowedAux(
  kind: AuxKind,
  ix: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
): boolean {
  if (kind === "computeBudgetInstructions") return isDiscardableBudget(ix);
  if (kind === "setupInstructions") return isTakerIdempotentAtaCreate(ix, request, accounts);
  return false;
}

function checkAuxInstructions(
  kind: AuxKind,
  value: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
): string | null {
  if (!Array.isArray(value) || value.length > MAX_AUX_INSTRUCTIONS) return "aux_instructions";
  for (const item of value) {
    const ix = parseIx(item);
    if (ix === null) return "aux_instruction_malformed";
    if (!onlyTakerSigns(ix, accounts.taker)) return "aux_signer";
    if (
      ix.programAddress === DFLOW_PROGRAM &&
      DFLOW_ALL_SWAP_DISCS.some((disc) => startsWith(ix.data, disc))
    ) {
      return "multiple_swaps";
    }
    if (!isAllowedAux(kind, ix, request, accounts)) return "aux_instruction_forbidden";
  }
  return null;
}

function checkSwapInstruction(
  swap: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
  quote: DflowQuote,
): string | null {
  if (swap.programAddress !== DFLOW_PROGRAM) return "swap_program";
  const dataErr = checkDflowSwapData(swap.data, request, quote.out, quote.route);
  if (dataErr !== null) return dataErr;
  if (swap.accounts.length < DFLOW_SWAP_ACCOUNTS.minLength) return "swap_accounts";
  if (FIXED_ACCOUNTS.some(([i, expected]) => swap.accounts[i]?.address !== expected)) {
    return "swap_accounts";
  }
  const auth = swap.accounts[DFLOW_SWAP_ACCOUNTS.userTokenAuthority];
  if (auth?.address !== accounts.taker || !auth.role.endsWith("s")) return "swap_signer";
  if (!onlyTakerSigns(swap, accounts.taker)) return "swap_signer";
  const remaining = swap.accounts.slice(DFLOW_SWAP_ACCOUNTS.minLength);
  const writable = (addr: Address) =>
    remaining.some((a) => a.address === addr && (a.role === "w" || a.role === "ws"));
  if (!writable(accounts.source)) return "swap_source";
  if (!writable(accounts.destination)) return "swap_destination";
  return null;
}

function parseLookupTables(value: unknown): Address[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const seen = new Set<Address>();
  for (const item of value) {
    const addr = asAddress(item);
    if (addr === null) return null;
    seen.add(addr);
  }
  return seen.size <= MAX_LOOKUP_TABLES ? [...seen] : null;
}

/** Parses a `POST /swap-instructions` JSON payload against `request`, `accounts`, and `quote`. */
export function parseDflowSwapInstructions(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
  quote: DflowQuote,
): DflowInstructionsParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (hasUnsafeInt(body)) return bad("amount_unsafe");
  if (body["transactionVersion"] !== "v0") return bad("transaction_version");
  const other = body["otherInstructions"];
  if (other !== undefined && other !== null && (!Array.isArray(other) || other.length > 0)) {
    return bad("other_instructions");
  }
  for (const field of [
    "computeBudgetInstructions",
    "setupInstructions",
    "cleanupInstructions",
  ] as const) {
    const auxErr = checkAuxInstructions(field, body[field], request, accounts);
    if (auxErr !== null) return bad(auxErr);
  }
  const swap = parseIx(body["swapInstruction"]);
  if (swap === null) return bad("swap_instruction");
  const swapErr = checkSwapInstruction(swap, request, accounts, quote);
  if (swapErr !== null) return bad(swapErr);
  const lookupTables = parseLookupTables(body["addressLookupTableAddresses"]);
  if (lookupTables === null) return bad("lookup_tables");
  return { ok: true, instructions: { swap, lookupTables } };
}

/** Parses raw `POST /swap-instructions` JSON source text using `parseJsonExact`. */
export function parseDflowSwapInstructionsText(
  text: string,
  request: QuoteRequest,
  accounts: TakerAccounts,
  quote: DflowQuote,
): DflowInstructionsParse {
  const parsed = parseJsonSafe(text);
  return parsed.ok
    ? parseDflowSwapInstructions(parsed.json, request, accounts, quote)
    : bad("invalid_json");
}
