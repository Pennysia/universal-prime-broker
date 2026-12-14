/**
 * Strict parser for Rango Exchange Solana swap responses (`GET /basic/quote` and
 * `GET /basic/swap`, rango/NOTES.md). Validates SOLANA blockchain echo, `resultType === "OK"`,
 * bigint raw output, and Solana v0 `serializedMessage` bytes.
 */
import { withinProtocolFeeCap } from "@upb/core/fees";
import { type Mint, type Raw, raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { WSOL_MINT } from "@upb/solana/constants";
import type { ProviderFailure } from "../http-source";
import { asRecord, decodeBase64 } from "../instruction";
import { rawOf, routeHash } from "../route";
import { MAX_V0_TX_BYTES } from "../v0-extract";

const PRINTABLE = /^[!-~ ]{1,64}$/;

export interface RangoProtocolFee {
  readonly kind: "input_token" | "output_token";
  readonly mint: Mint;
  readonly raw: Raw;
}

export interface RangoParsedQuote {
  readonly out: Raw;
  readonly providerMin: Raw | null;
  readonly protocolFee: RangoProtocolFee | null;
  readonly swapper: string;
  readonly txBytes: Uint8Array | null;
  readonly route: { readonly hops: RouteHop[] };
  readonly routeHash: string;
}

export type RangoParseResult =
  | { readonly ok: true; readonly quote: RangoParsedQuote }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

const bad = (reason: string): RangoParseResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

function mintMatches(tokenRec: Record<string, unknown>, expectedMint: string): boolean {
  if (tokenRec["blockchain"] !== "SOLANA") return false;
  const addr = tokenRec["address"];
  if (expectedMint === WSOL_MINT) {
    return addr === null || addr === undefined || addr === "" || addr === WSOL_MINT;
  }
  return addr === expectedMint;
}

function parseSerializedTx(txRec: Record<string, unknown>): Uint8Array | null {
  if (txRec["type"] !== "SOLANA") return null;
  if (txRec["txType"] !== undefined && txRec["txType"] !== "VERSIONED") return null;
  const msg = txRec["serializedMessage"];
  if (Array.isArray(msg)) {
    if (msg.length === 0 || msg.length > MAX_V0_TX_BYTES) return null;
    const out = new Uint8Array(msg.length);
    for (let i = 0; i < msg.length; i += 1) {
      const b = msg[i];
      // Rango's Java backend emits signed bytes (-128..127) alongside unsigned (0..255).
      if (typeof b !== "number" || !Number.isInteger(b) || b < -128 || b > 255) return null;
      out[i] = b & 0xff;
    }
    return out;
  }
  if (typeof msg === "string" && msg.length > 0) {
    return decodeBase64(msg, MAX_V0_TX_BYTES);
  }
  return null;
}

export function parseRangoResponse(json: unknown, request: QuoteRequest): RangoParseResult {
  const root = asRecord(json);
  if (root === null) return bad("envelope");

  const resultType = root["resultType"];
  if (resultType === "NO_ROUTE" || resultType === "INPUT_LIMIT_ISSUE") {
    return { ok: false, status: "no_route", reason: String(resultType).toLowerCase() };
  }
  if (resultType !== "OK") return bad("result_type");

  const route = asRecord(root["route"]);
  const from = asRecord(route?.["from"]);
  const to = asRecord(route?.["to"]);
  if (route === null || from === null || to === null) return bad("route");

  if (!mintMatches(from, request.sell) || !mintMatches(to, request.buy)) {
    return bad("mint_mismatch");
  }

  const out = rawOf(route["outputAmount"]);
  if (out === null) return bad("out_amount");
  if (out === 0n) return { ok: false, status: "no_route", reason: "zero_out" };

  let providerMin: Raw | null = null;
  if (route["outputAmountMin"] !== undefined && route["outputAmountMin"] !== null) {
    providerMin = rawOf(route["outputAmountMin"]);
    if (providerMin === null || providerMin > out) return bad("min_amount");
  }

  const swapperRec = asRecord(route["swapper"]);
  const swapperRaw = swapperRec?.["id"] ?? swapperRec?.["title"];
  const swapper =
    typeof swapperRaw === "string" && PRINTABLE.test(swapperRaw.trim())
      ? swapperRaw.trim()
      : "Rango";

  let txBytes: Uint8Array | null = null;
  const txVal = root["tx"];
  if (txVal !== undefined && txVal !== null) {
    const txRec = asRecord(txVal);
    if (txRec === null) return bad("tx_object");
    txBytes = parseSerializedTx(txRec);
    if (txBytes === null) return bad("tx_encoding");
  }

  let buyFeeSum = 0n;
  let sellFeeSum = 0n;
  const routeFees = route["fee"];
  if (Array.isArray(routeFees)) {
    for (const item of routeFees) {
      const rec = asRecord(item);
      if (rec === null || rec["expenseType"] !== "DECREASE_FROM_OUTPUT") continue;
      const amt = rawOf(rec["amount"]);
      if (amt === null) return bad("fee_amount");
      if (amt === 0n) continue;
      const tok = asRecord(rec["token"]);
      if (tok === null) return bad("fee_mint");
      if (mintMatches(tok, request.buy)) buyFeeSum += amt;
      else if (mintMatches(tok, request.sell)) sellFeeSum += amt;
      else return bad("fee_mint");
    }
  }
  if (buyFeeSum > 0n && sellFeeSum > 0n) return bad("fee_mint");
  if (buyFeeSum > 0n && !withinProtocolFeeCap(buyFeeSum, out)) {
    return bad("protocol_fee_cap");
  }
  if (sellFeeSum > 0n && !withinProtocolFeeCap(sellFeeSum, request.amount)) {
    return bad("protocol_fee_cap");
  }
  const protocolFee: RangoProtocolFee | null =
    buyFeeSum > 0n
      ? { kind: "output_token", mint: request.buy, raw: raw(buyFeeSum) }
      : sellFeeSum > 0n
        ? { kind: "input_token", mint: request.sell, raw: raw(sellFeeSum) }
        : null;

  const hops: RouteHop[] = [
    {
      venue: `Rango (${swapper})`,
      inMint: request.sell,
      outMint: request.buy,
      shareBps: 10_000,
    },
  ];
  return {
    ok: true,
    quote: {
      out,
      providerMin,
      protocolFee,
      swapper,
      txBytes,
      route: { hops },
      routeHash: routeHash("rango", [swapper, request.sell, request.buy]),
    },
  };
}
