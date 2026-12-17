/**
 * Wire DTOs and internal ticket types for the non-custodial Perps execution pipeline:
 * - POST /api/v1/perps/orders/build
 * - POST /api/v1/perps/orders/:id/submit
 * - GET  /api/v1/perps/orders/:id
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { BulkPreparedMarketOrder } from "@upb/solana/perps/bulk";
import type { PacificaSignedMessage } from "@upb/solana/perps/pacifica";
import type { PerpsOrderType, PerpsTimeInForce } from "./tpsl-guardrails";
import type { PerpsSide, PerpsVenueId } from "./types";

export type PerpsOrderAction = "open" | "close" | "deposit" | "withdraw" | "tpsl" | "cancel";
export type PerpsOrderKind = "message" | "transaction";
export type PerpsOrderStatus = "built" | "submitted" | "filled" | "failed";
export type PerpsExecutionMode = "standard" | "mev_protect";

export interface PerpsOrderBuildRequest {
  readonly venue: PerpsVenueId;
  readonly action: PerpsOrderAction;
  readonly symbol: string;
  readonly side?: PerpsSide;
  readonly orderType?: PerpsOrderType;
  readonly limitPriceUsd?: string;
  readonly tif?: PerpsTimeInForce;
  readonly takeProfitPriceUsd?: string;
  readonly stopLossPriceUsd?: string;
  readonly collateralUsd?: string;
  readonly leverage?: number;
  readonly sizeBase?: string;
  /** Optional partial close percentage in basis points (100..10000; 10000 = full close). */
  readonly closeRatioBps?: number;
  /** Exchange order id when cancelling a resting limit order (`action: "cancel"`). */
  readonly venueOrderId?: string;
  readonly isolated?: boolean;
  readonly executionMode?: PerpsExecutionMode;
  readonly wallet: string;
}

export interface PerpsOrderReview {
  readonly venue: PerpsVenueId;
  readonly action: PerpsOrderAction;
  readonly symbol: string;
  readonly side: PerpsSide | null;
  readonly orderType?: PerpsOrderType;
  readonly limitPriceUsd?: string | null;
  readonly takeProfitPriceUsd?: string | null;
  readonly stopLossPriceUsd?: string | null;
  readonly estTakeProfitUsd?: string | null;
  readonly estStopLossUsd?: string | null;
  readonly riskRewardRatio?: string | null;
  readonly collateralUsd: string | null;
  readonly sizeUsd: string | null;
  readonly sizeBase: string | null;
  readonly leverage: number | null;
  readonly entryPriceUsd: string | null;
  readonly estFeeUsd: string | null;
  readonly estLiquidationPriceUsd: string | null;
  readonly summary: string;
}

export interface PerpsSignableMessage {
  readonly id: string;
  readonly type: string;
  readonly signingBytesB64: string;
  readonly summary: string;
}

export interface StoredSignableMessage extends PerpsSignableMessage {
  readonly signingBytes: Uint8Array;
  readonly endpoint: string;
  readonly payload?: PacificaSignedMessage;
  readonly bulkBody?: Pick<BulkPreparedMarketOrder, "wireAction" | "nonceStr">;
  readonly sigMode?: "base58";
}

export type PerpsOrderBuildResponse =
  | {
      readonly orderId: string;
      readonly venue: PerpsVenueId;
      readonly action: PerpsOrderAction;
      readonly kind: "message";
      readonly messages: readonly PerpsSignableMessage[];
      readonly expiresAt: UnixMs;
      readonly review: PerpsOrderReview;
    }
  | {
      readonly orderId: string;
      readonly venue: PerpsVenueId;
      readonly action: PerpsOrderAction;
      readonly kind: "transaction";
      readonly transactionB64: string;
      readonly messageHash: string;
      readonly expiresAt: UnixMs;
      readonly review: PerpsOrderReview;
    };

export type PerpsOrderSubmitRequest =
  | { readonly signatures: readonly { readonly id: string; readonly signature: string }[] }
  | { readonly signedTransaction: string };

export interface PerpsOrderSubmitResponse {
  readonly orderId: string;
  readonly venue: PerpsVenueId;
  readonly status: "submitted" | "filled";
  readonly venueOrderId: string | null;
  readonly signature: string | null;
}

export interface PerpsOrderStatusResponse {
  readonly orderId: string;
  readonly venue: PerpsVenueId;
  readonly action: PerpsOrderAction;
  readonly symbol: string;
  readonly wallet: string;
  readonly kind: PerpsOrderKind;
  readonly status: PerpsOrderStatus;
  readonly venueOrderId: string | null;
  readonly signature: string | null;
  readonly createdAt: UnixMs;
  readonly expiresAt: UnixMs;
  readonly updatedAt: UnixMs;
  readonly review: PerpsOrderReview;
}

export interface StoredPerpsOrder {
  readonly orderId: string;
  readonly venue: PerpsVenueId;
  readonly action: PerpsOrderAction;
  readonly symbol: string;
  readonly wallet: string;
  readonly kind: PerpsOrderKind;
  readonly messages?: readonly StoredSignableMessage[];
  readonly txMessage?: Uint8Array;
  readonly messageHash?: string;
  readonly executionMode?: PerpsExecutionMode;
  readonly review: PerpsOrderReview;
  readonly createdAt: UnixMs;
  readonly expiresAt: UnixMs;
  status: PerpsOrderStatus;
  venueOrderId: string | null;
  signature: string | null;
  updatedAt: UnixMs;
}
