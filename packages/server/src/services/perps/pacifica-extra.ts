/**
 * Auxiliary Pacifica off-chain signing message builders: `withdraw`, `tpsl` (set_position_tpsl),
 * and `cancel` (cancel_order). Produces canonical sorted-JSON signing bytes stored verbatim.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { type PacificaValue, pacificaSigningBytes } from "@upb/solana/perps/pacifica";
import type { RandomFn } from "../../module";
import type {
  PerpsOrderBuildRequest,
  PerpsOrderReview,
  StoredSignableMessage,
} from "./order-types";

const PACIFICA_EXPIRY_MS = 60_000;

export function newPacificaUuidV4(random: RandomFn): string {
  const b = new Uint8Array(random(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Buffer.from(b).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function buildPacificaTpslFields(params: {
  readonly takeProfitPriceUsd: string | null;
  readonly stopLossPriceUsd: string | null;
  readonly random: RandomFn;
}): { readonly [key: string]: PacificaValue } {
  const out: Record<string, PacificaValue> = {};
  if (params.takeProfitPriceUsd !== null) {
    out["take_profit"] = {
      stop_price: params.takeProfitPriceUsd,
      client_order_id: newPacificaUuidV4(params.random),
      trigger_price_type: "mark_price",
    };
  }
  if (params.stopLossPriceUsd !== null) {
    out["stop_loss"] = {
      stop_price: params.stopLossPriceUsd,
      client_order_id: newPacificaUuidV4(params.random),
      trigger_price_type: "mark_price",
    };
  }
  return out;
}

export function buildPacificaWithdraw(
  req: PerpsOrderBuildRequest,
  now: UnixMs,
  random: RandomFn,
): { messages: StoredSignableMessage[]; review: PerpsOrderReview } {
  const parsed =
    req.collateralUsd !== undefined ? parseDecimal(req.collateralUsd.trim(), 6, "refuse") : null;
  if (parsed === null || !parsed.ok || parsed.value < 1_000_000n) {
    throw new ApiError("bad_request", "Withdraw amount must be at least 1 USDC");
  }
  const amount = toDecimalString(parsed.value, 6);
  const payload = {
    type: "withdraw",
    timestamp: now,
    expiryWindow: PACIFICA_EXPIRY_MS,
    data: { amount, idempotency_key: newPacificaUuidV4(random) },
  };
  const bytes = pacificaSigningBytes(payload);
  if (bytes === null) throw new ApiError("bad_request", "Cannot encode withdraw message");
  return {
    messages: [
      {
        id: "m1",
        type: "withdraw",
        signingBytes: bytes,
        signingBytesB64: Buffer.from(bytes).toString("base64"),
        summary: `Withdraw $${amount} USDC from Pacifica`,
        endpoint: "/account/withdraw",
        payload,
      },
    ],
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

export function buildPacificaPositionTpsl(params: {
  readonly req: PerpsOrderBuildRequest;
  readonly symbolUpper: string;
  readonly bookSymbol: string;
  readonly now: UnixMs;
  readonly random: RandomFn;
}): { messages: StoredSignableMessage[]; review: PerpsOrderReview } {
  const { req, symbolUpper, bookSymbol, now, random } = params;
  const tp = req.takeProfitPriceUsd?.trim() || null;
  const sl = req.stopLossPriceUsd?.trim() || null;
  if (req.side === undefined || (tp === null && sl === null)) {
    throw new ApiError(
      "bad_request",
      "tpsl requires side and at least one of takeProfitPriceUsd or stopLossPriceUsd",
    );
  }
  const payload = {
    type: "set_position_tpsl",
    timestamp: now,
    expiryWindow: PACIFICA_EXPIRY_MS,
    data: {
      symbol: bookSymbol,
      side: req.side === "long" ? "bid" : "ask",
      ...buildPacificaTpslFields({ takeProfitPriceUsd: tp, stopLossPriceUsd: sl, random }),
    },
  };
  const bytes = pacificaSigningBytes(payload);
  if (bytes === null) throw new ApiError("bad_request", "Cannot encode TP/SL message");
  const label = [tp ? `TP $${tp}` : null, sl ? `SL $${sl}` : null].filter(Boolean).join(" / ");
  return {
    messages: [
      {
        id: "m1",
        type: "set_position_tpsl",
        signingBytes: bytes,
        signingBytesB64: Buffer.from(bytes).toString("base64"),
        summary: `Update ${bookSymbol} ${req.side} ${label}`,
        endpoint: "/positions/tpsl",
        payload,
      },
    ],
    review: {
      venue: "pacifica",
      action: "tpsl",
      symbol: symbolUpper,
      side: req.side,
      takeProfitPriceUsd: tp,
      stopLossPriceUsd: sl,
      collateralUsd: null,
      sizeUsd: null,
      sizeBase: null,
      leverage: null,
      entryPriceUsd: null,
      estFeeUsd: "0",
      estLiquidationPriceUsd: null,
      summary: `Set Pacifica ${bookSymbol} ${label}`,
    },
  };
}

export function buildPacificaCancel(params: {
  readonly req: PerpsOrderBuildRequest;
  readonly symbolUpper: string;
  readonly bookSymbol: string;
  readonly now: UnixMs;
}): { messages: StoredSignableMessage[]; review: PerpsOrderReview } {
  const { req, symbolUpper, bookSymbol, now } = params;
  const oid = req.venueOrderId?.trim();
  if (!oid) throw new ApiError("bad_request", "cancel requires venueOrderId");
  const numericId = /^\d+$/.test(oid) ? Number(oid) : null;
  const payload = {
    type: "cancel_order",
    timestamp: now,
    expiryWindow: PACIFICA_EXPIRY_MS,
    data: {
      symbol: bookSymbol,
      ...(numericId !== null && Number.isSafeInteger(numericId)
        ? { order_id: numericId }
        : { client_order_id: oid }),
    },
  };
  const bytes = pacificaSigningBytes(payload);
  if (bytes === null) throw new ApiError("bad_request", "Cannot encode cancel message");
  return {
    messages: [
      {
        id: "m1",
        type: "cancel_order",
        signingBytes: bytes,
        signingBytesB64: Buffer.from(bytes).toString("base64"),
        summary: `Cancel Pacifica ${bookSymbol} order #${oid}`,
        endpoint: "/orders/cancel",
        payload,
      },
    ],
    review: {
      venue: "pacifica",
      action: "cancel",
      symbol: symbolUpper,
      side: null,
      collateralUsd: null,
      sizeUsd: null,
      sizeBase: null,
      leverage: null,
      entryPriceUsd: null,
      estFeeUsd: "0",
      estLiquidationPriceUsd: null,
      summary: `Cancel Pacifica ${bookSymbol} order #${oid}`,
    },
  };
}
