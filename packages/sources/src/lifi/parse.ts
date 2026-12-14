/**
 * Strict parser for LI.FI `GET /v1/quote` same-chain Solana responses (lifi/NOTES.md).
 * Validates Solana chain IDs, token mint echo, bigint raw amounts, non-zero output,
 * optional `toAmountMin`, tool name, and optional base64 v0 `transactionRequest.data`.
 */
import { withinProtocolFeeCap } from "@upb/core/fees";
import { type Raw, raw, type UnixMs } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { SYSTEM_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { rawOf, routeHash } from "../route";

export const LIFI_SOLANA_CHAIN_ID = 1151111081099710;
const PRINTABLE_TOOL = /^[!-~ ]{1,64}$/;

export interface LifiParsedQuote {
  readonly out: Raw;
  readonly providerMin: Raw | null;
  readonly protocolFeeRaw: Raw | null;
  readonly tool: string;
  readonly txBase64: string | null;
  readonly route: { readonly hops: RouteHop[] };
  readonly routeHash: string;
  readonly expiresAt: UnixMs | null;
}

export type LifiParseResult =
  | { readonly ok: true; readonly quote: LifiParsedQuote }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

const bad = (reason: string): LifiParseResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

function checkSolanaChain(value: unknown): boolean {
  return value === undefined || value === LIFI_SOLANA_CHAIN_ID || value === "SOL";
}

export function parseLifiQuote(json: unknown, request: QuoteRequest): LifiParseResult {
  const root = asRecord(json);
  const action = asRecord(root?.["action"]);
  const estimate = asRecord(root?.["estimate"]);
  if (root === null || action === null || estimate === null) return bad("envelope");

  if (!checkSolanaChain(action["fromChainId"]) || !checkSolanaChain(action["toChainId"])) {
    return bad("chain_mismatch");
  }

  const fromToken = asRecord(action["fromToken"]);
  const toToken = asRecord(action["toToken"]);
  const inMint = fromToken?.["address"];
  const outMint = toToken?.["address"];

  const amountIn = rawOf(estimate["fromAmount"] ?? action["fromAmount"]);
  const out = rawOf(estimate["toAmount"]);
  if (amountIn === null || out === null) return bad("amounts");
  if (out === 0n) return { ok: false, status: "no_route", reason: "zero_out" };

  let providerMin: Raw | null = null;
  const rawMin = estimate["toAmountMin"];
  if (rawMin !== undefined && rawMin !== null) {
    providerMin = rawOf(rawMin);
    if (providerMin === null) return bad("min_amount");
  }

  const echo = checkEcho(request, {
    inMint,
    outMint,
    amountIn,
    out,
    providerMin: providerMin ?? out,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };

  const toolRaw = root["tool"] ?? estimate["tool"];
  if (typeof toolRaw !== "string" || !PRINTABLE_TOOL.test(toolRaw.trim())) return bad("tool");
  const tool = toolRaw.trim();
  const toolDetails = asRecord(root["toolDetails"]);
  const venueRaw = toolDetails?.["name"];
  const venue =
    typeof venueRaw === "string" && PRINTABLE_TOOL.test(venueRaw.trim()) ? venueRaw.trim() : tool;

  let txBase64: string | null = null;
  const txReq = root["transactionRequest"];
  if (txReq !== undefined && txReq !== null) {
    const txRec = asRecord(txReq);
    if (txRec === null) return bad("transaction_request");
    const data = txRec["data"];
    if (data !== undefined && data !== null) {
      if (typeof data !== "string" || data.length === 0) return bad("transaction_data");
      txBase64 = data;
    }
  }

  let protocolFeeSum = 0n;
  const feeCosts = estimate["feeCosts"];
  if (Array.isArray(feeCosts)) {
    for (const item of feeCosts) {
      const rec = asRecord(item);
      if (rec === null || rec["included"] !== true) continue;
      const amt = rawOf(rec["amount"]);
      if (amt === null) return bad("fee_amount");
      if (amt === 0n) continue;
      const tok = asRecord(rec["token"]);
      const addr = tok?.["address"];
      const matchesSell =
        addr === request.sell ||
        (request.sell === WSOL_MINT && addr === (SYSTEM_PROGRAM as string));
      if (!matchesSell) return bad("fee_mint");
      protocolFeeSum += amt;
    }
  }
  if (protocolFeeSum > 0n && !withinProtocolFeeCap(protocolFeeSum, request.amount)) {
    return bad("protocol_fee_cap");
  }

  const hops: RouteHop[] = [
    { venue: `LI.FI (${venue})`, inMint: request.sell, outMint: request.buy, shareBps: 10_000 },
  ];

  return {
    ok: true,
    quote: {
      out,
      providerMin,
      protocolFeeRaw: protocolFeeSum > 0n ? raw(protocolFeeSum) : null,
      tool,
      txBase64,
      route: { hops },
      routeHash: routeHash("lifi", [tool, request.sell, request.buy]),
      expiresAt: null,
    },
  };
}
