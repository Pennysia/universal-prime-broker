/**
 * Pacifica off-chain signing message builder for `open`, `close`, and `withdraw`.
 * Produces canonical sorted-JSON signing bytes stored verbatim in the order ticket.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { pacificaSigningBytes } from "@upb/solana/perps/pacifica";
import type { RandomFn } from "../../module";
import { validatePerpsOrder } from "./guardrails";
import type {
  PerpsOrderBuildRequest,
  PerpsOrderReview,
  StoredSignableMessage,
} from "./order-types";
import type { PerpsGuardrailConfig } from "./types";
import type { PerpsVenueRegistry } from "./venues";

const PACIFICA_EXPIRY_MS = 60_000;

/** Formats 16 random bytes as an RFC 4122 UUID v4 string required by Pacifica REST (`client_order_id`, `idempotency_key`). */
function newUuidV4(random: RandomFn): string {
  const b = new Uint8Array(random(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Buffer.from(b).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function parseUsdRaw(text: string | undefined): bigint | null {
  if (text === undefined) return null;
  const res = parseDecimal(text.trim(), 6, "refuse");
  return res.ok && res.value > 0n ? res.value : null;
}

/** Quantizes USD notional / mark price down to an exact integer multiple of `lotSize` (bigint). */
export function quantizePacificaBase(
  sizeE6: bigint,
  markE6: bigint,
  lotSize: string | null | undefined,
): string | null {
  if (sizeE6 <= 0n || markE6 <= 0n) return null;
  if (lotSize != null && lotSize.trim() !== "") {
    const lotE12 = parseDecimal(lotSize.trim(), 12, "truncate");
    if (lotE12.ok && lotE12.value > 0n) {
      const rawE12 = (sizeE6 * 1_000_000_000_000n) / markE6;
      const lots = rawE12 / lotE12.value;
      if (lots <= 0n) return null;
      return toDecimalString(lots * lotE12.value, 12);
    }
  }
  const baseE4 = (sizeE6 * 10_000n) / markE6;
  return baseE4 > 0n ? toDecimalString(baseE4, 4) : null;
}

export async function buildPacificaMessages(params: {
  readonly req: PerpsOrderBuildRequest;
  readonly symbolUpper: string;
  readonly bookSymbol: string;
  readonly now: UnixMs;
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsGuardrailConfig;
  readonly random: RandomFn;
  readonly signal: AbortSignal;
}): Promise<{ messages: StoredSignableMessage[]; review: PerpsOrderReview }> {
  const { req, symbolUpper, bookSymbol, now, venues, config, random, signal } = params;
  const messages: StoredSignableMessage[] = [];

  if (req.action === "withdraw") {
    const amountRaw = parseUsdRaw(req.collateralUsd);
    if (amountRaw === null || amountRaw < 1_000_000n) {
      throw new ApiError("bad_request", "Withdraw amount must be at least 1 USDC");
    }
    const amount = toDecimalString(amountRaw, 6);
    const payload = {
      type: "withdraw",
      timestamp: now,
      expiryWindow: PACIFICA_EXPIRY_MS,
      data: { amount, idempotency_key: newUuidV4(random) },
    };
    const bytes = pacificaSigningBytes(payload);
    if (bytes === null) throw new ApiError("bad_request", "Cannot encode withdraw message");
    messages.push({
      id: "m1",
      type: "withdraw",
      signingBytes: bytes,
      signingBytesB64: Buffer.from(bytes).toString("base64"),
      summary: `Withdraw $${amount} USDC from Pacifica`,
      endpoint: "/account/withdraw",
      payload,
    });
    return {
      messages,
      review: {
        venue: "pacifica",
        action: "withdraw",
        symbol: "USDC",
        side: null,
        collateralUsd: amount,
        sizeUsd: amount,
        sizeBase: null,
        leverage: null,
        entryPriceUsd: null,
        estFeeUsd: "1",
        estLiquidationPriceUsd: null,
        summary: `Withdraw $${amount} USDC from Pacifica`,
      },
    };
  }

  const venueRes = await venues.fetchVenue("pacifica", signal);
  if (!venueRes.ok) throw new ApiError("upstream_unavailable", "Pacifica markets unavailable");
  const market = venueRes.markets.find((m) => m.symbol === symbolUpper);
  if (market === undefined) {
    throw new ApiError("not_found", `Pacifica market ${symbolUpper} not found`);
  }

  if (req.action === "open") {
    if (req.side === undefined || req.collateralUsd === undefined || req.leverage === undefined) {
      throw new ApiError("bad_request", "open requires side, collateralUsd, and leverage");
    }
    const checked = validatePerpsOrder(
      {
        symbol: symbolUpper,
        side: req.side,
        collateralUsd: req.collateralUsd,
        leverage: req.leverage,
        venue: "pacifica",
      },
      market,
      config,
      now,
    );
    if (!checked.ok) throw new ApiError("policy_refused", checked.reason, { code: checked.code });

    const levPayload = {
      type: "update_leverage",
      timestamp: now,
      expiryWindow: PACIFICA_EXPIRY_MS,
      data: { symbol: bookSymbol, leverage: Math.round(req.leverage) },
    };
    const levBytes = pacificaSigningBytes(levPayload);
    if (levBytes === null) throw new ApiError("bad_request", "Cannot encode leverage message");
    messages.push({
      id: "m1",
      type: "update_leverage",
      signingBytes: levBytes,
      signingBytesB64: Buffer.from(levBytes).toString("base64"),
      summary: `Set ${bookSymbol} leverage to ${Math.round(req.leverage)}x`,
      endpoint: "/account/leverage",
      payload: levPayload,
    });

    const sizeE6 = parseDecimal(checked.preview.sizeUsd, 6, "truncate");
    const markE6 = parseDecimal(market.markPriceUsd, 6, "truncate");
    if (!sizeE6.ok || !markE6.ok || markE6.value <= 0n) {
      throw new ApiError("upstream_unavailable", "Invalid market mark price");
    }
    const quantized = quantizePacificaBase(sizeE6.value, markE6.value, market.lotSize);
    const amount = req.sizeBase?.trim() || quantized;
    if (amount === null) {
      throw new ApiError("bad_request", `Order size is below Pacifica lot size for ${bookSymbol}`);
    }
    const ordPayload = {
      type: "create_market_order",
      timestamp: now + 1,
      expiryWindow: PACIFICA_EXPIRY_MS,
      data: {
        symbol: bookSymbol,
        amount,
        side: req.side === "long" ? "bid" : "ask",
        slippage_percent: "1",
        reduce_only: false,
        client_order_id: newUuidV4(random),
      },
    };
    const ordBytes = pacificaSigningBytes(ordPayload);
    if (ordBytes === null) throw new ApiError("bad_request", "Cannot encode order message");
    messages.push({
      id: "m2",
      type: "create_market_order",
      signingBytes: ordBytes,
      signingBytesB64: Buffer.from(ordBytes).toString("base64"),
      summary: `Open ${req.side} ${amount} ${bookSymbol} (~$${checked.preview.sizeUsd})`,
      endpoint: "/orders/create_market",
      payload: ordPayload,
    });
    return {
      messages,
      review: {
        venue: "pacifica",
        action: "open",
        symbol: symbolUpper,
        side: req.side,
        collateralUsd: checked.preview.collateralUsd,
        sizeUsd: checked.preview.sizeUsd,
        sizeBase: amount,
        leverage: req.leverage,
        entryPriceUsd: checked.preview.entryPriceUsd,
        estFeeUsd: checked.preview.estFeeUsd,
        estLiquidationPriceUsd: checked.preview.estLiquidationPriceUsd,
        summary: `Pacifica ${req.side} ${bookSymbol} ${req.leverage}x ($${checked.preview.sizeUsd})`,
      },
    };
  }

  if (req.side === undefined || !req.sizeBase?.trim()) {
    throw new ApiError("bad_request", "close requires side and sizeBase");
  }
  const amount = req.sizeBase.trim();
  const closePayload = {
    type: "create_market_order",
    timestamp: now,
    expiryWindow: PACIFICA_EXPIRY_MS,
    data: {
      symbol: bookSymbol,
      amount,
      side: req.side === "long" ? "ask" : "bid",
      slippage_percent: "1",
      reduce_only: true,
      client_order_id: newUuidV4(random),
    },
  };
  const closeBytes = pacificaSigningBytes(closePayload);
  if (closeBytes === null) throw new ApiError("bad_request", "Cannot encode close message");
  messages.push({
    id: "m1",
    type: "create_market_order",
    signingBytes: closeBytes,
    signingBytesB64: Buffer.from(closeBytes).toString("base64"),
    summary: `Close ${req.side} ${amount} ${bookSymbol} (reduce-only)`,
    endpoint: "/orders/create_market",
    payload: closePayload,
  });
  return {
    messages,
    review: {
      venue: "pacifica",
      action: "close",
      symbol: symbolUpper,
      side: req.side,
      collateralUsd: null,
      sizeUsd: null,
      sizeBase: amount,
      leverage: null,
      entryPriceUsd: market.markPriceUsd,
      estFeeUsd: null,
      estLiquidationPriceUsd: null,
      summary: `Close Pacifica ${req.side} ${amount} ${bookSymbol}`,
    },
  };
}
