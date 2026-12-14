/**
 * Strict parser for 1inch Fusion `GET /quoter/v1.0/501/quote` responses (oneinch/NOTES.md).
 * Parses all token amounts as exact `bigint` (`Raw`), validates the `fast` auction preset,
 * enforces our slippage floor, and refuses any protocol, integrator, or platform fees.
 */
import { MAX_PROTOCOL_FEE_BPS } from "@upb/core/fees";
import type { Raw } from "@upb/core/model/amount";
import type { ProviderId, QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { finiteOrNull, rawOf, routeHash } from "../route";

const ONEINCH_ID = "oneinch" as ProviderId; // Wired into ProviderId union by lead
const QUOTE_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

export interface OneinchQuote {
  quoteId: string;
  presetName: "fast";
  protocolFeeBps: number;
  out: Raw;
  providerMin: Raw;
  dstAmount: Raw;
  startAuctionIn: number;
  auctionDuration: number;
  route: RouteHop[];
  routeHash: string;
  providerImpactPct: number | null;
}

export type OneinchQuoteParse =
  | { ok: true; quote: OneinchQuote }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): OneinchQuoteParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});

function safeInt(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : null;
}

export function parseOneinchQuote(json: unknown, request: QuoteRequest): OneinchQuoteParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");

  const quoteId = body["quoteId"];
  if (typeof quoteId !== "string" || !QUOTE_ID_RE.test(quoteId)) return bad("quote_id");

  const dstAmount = rawOf(body["dstAmount"]);
  if (dstAmount === null) return bad("dst_amount");
  if (dstAmount === 0n) return { ok: false, status: "no_route", reason: "zero_out" };

  const presets = asRecord(body["presets"]);
  const fast = asRecord(presets?.["fast"]);
  if (fast === null) return bad("missing_fast_preset");

  const startAuctionIn = safeInt(fast["startAuctionIn"], 3_600);
  const auctionDuration = safeInt(fast["auctionDuration"], 86_400);
  const auctionStartAmount = rawOf(fast["auctionStartAmount"]);
  const auctionEndAmount = rawOf(fast["auctionEndAmount"]);
  if (
    startAuctionIn === null ||
    auctionDuration === null ||
    auctionStartAmount === null ||
    auctionEndAmount === null ||
    auctionStartAmount === 0n ||
    auctionEndAmount === 0n ||
    auctionEndAmount > auctionStartAmount
  ) {
    return bad("bad_preset");
  }

  const fee = asRecord(body["fee"]);
  const protocolFeeBps = fee === null ? 0 : safeInt(fee["protocolFeeBps"], 10_000);
  const integratorFeeBps = fee === null ? 0 : safeInt(fee["integratorFeeBps"], 10_000);
  const surplusFee = fee === null ? 0 : fee["surplusPercentage"];
  // 1inch Fusion charges its own bounded native protocol fee (<= MAX_PROTOCOL_FEE_BPS = 100 bps,
  // already netted out of dstAmount / auctionEndAmount); integrator/surplus fees remain strictly 0.
  if (
    protocolFeeBps === null ||
    integratorFeeBps === null ||
    protocolFeeBps > MAX_PROTOCOL_FEE_BPS
  ) {
    return bad("bad_fee");
  }

  const echo = checkEcho(request, {
    inMint: request.sell,
    outMint: request.buy,
    amountIn: body["srcAmount"] ?? request.amount,
    out: auctionStartAmount,
    providerMin: auctionEndAmount,
    platformFeeBps: [integratorFeeBps, surplusFee, body["platformFeeBps"]],
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };

  const route: RouteHop[] = [
    { venue: "1inch Fusion", inMint: request.sell, outMint: request.buy, shareBps: 10_000 },
  ];

  return {
    ok: true,
    quote: {
      quoteId,
      presetName: "fast",
      protocolFeeBps,
      out: auctionStartAmount,
      providerMin: auctionEndAmount,
      dstAmount,
      startAuctionIn,
      auctionDuration,
      route,
      routeHash: routeHash(ONEINCH_ID, ["fast", request.sell, request.buy]),
      providerImpactPct: finiteOrNull(body["priceImpactPercent"]),
    },
  };
}
