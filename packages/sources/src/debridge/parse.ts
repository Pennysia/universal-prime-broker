/**
 * Strict parser for deBridge DLN same-chain Solana responses (`GET /v1.0/chain/estimation`
 * and `GET /v1.0/chain/transaction`, debridge/NOTES.md).
 * Validates token mint echo, bigint raw amounts, non-zero output, optional `minAmount`,
 * and optional `0x`-hex v0 `tx.data`.
 */
import { withinProtocolFeeCap } from "@upb/core/fees";
import { type Mint, type Raw, raw, type UnixMs } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { rawOf, routeHash } from "../route";

export interface DebridgeParsedQuote {
  readonly out: Raw;
  readonly providerMin: Raw | null;
  readonly protocolFee: { readonly mint: Mint; readonly raw: Raw } | null;
  readonly txHex: string | null;
  readonly route: { readonly hops: RouteHop[] };
  readonly routeHash: string;
  readonly expiresAt: UnixMs | null;
}

export type DebridgeParseResult =
  | { readonly ok: true; readonly quote: DebridgeParsedQuote }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

const bad = (reason: string): DebridgeParseResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

export function parseDebridgeQuote(json: unknown, request: QuoteRequest): DebridgeParseResult {
  const root = asRecord(json);
  if (root === null) return bad("envelope");

  // `/chain/estimation` nests under `estimation`; `/chain/transaction` places `tokenIn`/`tokenOut` at root.
  const est = asRecord(root["estimation"]) ?? root;
  const tokenIn = asRecord(est["tokenIn"]);
  const tokenOut = asRecord(est["tokenOut"]);
  if (tokenIn === null || tokenOut === null) return bad("tokens");

  const amountIn = rawOf(tokenIn["amount"]);
  const out = rawOf(tokenOut["amount"]);
  if (amountIn === null || out === null) return bad("amounts");
  if (out === 0n) return { ok: false, status: "no_route", reason: "zero_out" };

  let providerMin: Raw | null = null;
  const rawMin = tokenOut["minAmount"];
  if (rawMin !== undefined && rawMin !== null) {
    providerMin = rawOf(rawMin);
    if (providerMin === null) return bad("min_amount");
  }

  const echo = checkEcho(request, {
    inMint: tokenIn["address"],
    outMint: tokenOut["address"],
    amountIn,
    out,
    providerMin: providerMin ?? out,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };

  let txHex: string | null = null;
  const tx = root["tx"];
  if (tx !== undefined && tx !== null) {
    const txRec = asRecord(tx);
    if (txRec === null) return bad("tx_object");
    const data = txRec["data"];
    if (data !== undefined && data !== null) {
      if (typeof data !== "string" || data.length === 0) return bad("tx_data");
      txHex = data;
    }
  }

  let sellFee = 0n;
  let buyFee = 0n;
  const costs = est["costsDetails"];
  if (Array.isArray(costs)) {
    for (const item of costs) {
      const rec = asRecord(item);
      const payload = asRecord(rec?.["payload"]);
      if (rec === null || payload === null) continue;
      const amt = rawOf(payload["feeAmount"]);
      if (amt === null || amt === 0n) continue;
      if (rec["tokenIn"] === request.sell) sellFee += amt;
      else if (rec["tokenIn"] === request.buy) buyFee += amt;
    }
  }
  if (sellFee > 0n && !withinProtocolFeeCap(sellFee, request.amount)) {
    return bad("protocol_fee_cap");
  }
  if (buyFee > 0n && !withinProtocolFeeCap(buyFee, out)) {
    return bad("protocol_fee_cap");
  }
  const protocolFee =
    sellFee > 0n
      ? { mint: request.sell, raw: raw(sellFee) }
      : buyFee > 0n
        ? { mint: request.buy, raw: raw(buyFee) }
        : null;

  const hops: RouteHop[] = [
    { venue: "deBridge DLN", inMint: request.sell, outMint: request.buy, shareBps: 10_000 },
  ];

  return {
    ok: true,
    quote: {
      out,
      providerMin,
      protocolFee,
      txHex,
      route: { hops },
      routeHash: routeHash("debridge", [request.sell, request.buy]),
      expiresAt: null,
    },
  };
}
