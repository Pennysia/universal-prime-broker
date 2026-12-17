/**
 * Order wire schemas: the build request, the ticket the wallet signs, the submit request and
 * the read-only order view with its checks, receipt and failure reason.
 */
import * as v from "valibot";
import type { Wallet } from "../model/amount";
import type {
  BuildTicket,
  Check,
  CheckAmount,
  CheckId,
  EscrowPhase,
  FailureReason,
  OrderSettlement,
  OrderState,
  OrderTerms,
  OrderView,
  Receipt,
} from "../model/order";
import {
  picklistOf,
  SignatureSchema,
  TakerSchema,
  text,
  U64Schema,
  UnixMsSchema,
  type WireSchema,
} from "./primitives";
import { FillRowSchema } from "./report";
import { isSingleSignerTransaction } from "./transaction";
import { FeeLineSchema, IdSchema, ProviderIdSchema, TokenAmountSchema } from "./values";

export type ExecutionMode = "standard" | "mev_protect";

export interface BuildRequest {
  quoteId: string;
  offerId: string;
  taker: Wallet;
  /** Optional execution lane: "standard" (Helius SWQOS) or "mev_protect" (Sender Max multi-path). */
  executionMode?: ExecutionMode | undefined;
}

export interface SubmitRequest {
  /** base64: the ticket's transaction with the wallet's signature in its one slot. */
  signedTransaction: string;
}

export interface BundleSubmitItem {
  orderId: string;
  signedTransaction: string;
}

export interface BundleSubmitRequest {
  orders: BundleSubmitItem[];
}

export interface BundleSubmitResponse {
  atomic: boolean;
  bundleId: string | null;
  orders: OrderView[];
}

const OfferIdSchema = text(128);
const ExecutionModeSchema = picklistOf<ExecutionMode>({
  standard: true,
  mev_protect: true,
});

/** POST /api/v1/orders. */
export const BuildRequestSchema: WireSchema<BuildRequest> = v.strictObject({
  quoteId: IdSchema,
  offerId: OfferIdSchema,
  taker: TakerSchema,
  executionMode: v.optional(ExecutionModeSchema),
});

const SignedTxSchema = v.pipe(
  v.string(),
  v.check(
    (tx) => isSingleSignerTransaction(tx, "signed"),
    "not a signed single-signer v0 transaction",
  ),
);

/** POST /api/v1/orders/:id/submit. */
export const SubmitRequestSchema: WireSchema<SubmitRequest> = v.strictObject({
  signedTransaction: SignedTxSchema,
});

/** POST /api/v1/orders/bundle/submit (atomic 2..5 order bundle via Helius sendBundle). */
export const BundleSubmitRequestSchema: WireSchema<BundleSubmitRequest> = v.strictObject({
  orders: v.pipe(
    v.array(v.strictObject({ orderId: IdSchema, signedTransaction: SignedTxSchema })),
    v.minLength(2),
    v.maxLength(5),
  ),
});

const CheckIdSchema = picklistOf<CheckId>({
  built_by_us: true,
  grammar: true,
  swap_allowed: true,
  output_guard: true,
  input_guard: true,
  simulated_delivery: true,
  delivery_in_guard: true,
  no_approvals: true,
  other_accounts_unchanged: true,
  sol_spend: true,
});

export const CheckAmountSchema: WireSchema<CheckAmount> = v.object({
  label: text(40),
  amount: TokenAmountSchema,
});

/** Only passed checks travel: a failed check is an error, never a ticket. */
export const CheckSchema: WireSchema<Check> = v.object({
  id: CheckIdSchema,
  ok: v.literal(true),
  detail: text(200),
  amounts: v.pipe(v.array(CheckAmountSchema), v.maxLength(4)),
});

export const OrderTermsSchema: WireSchema<OrderTerms> = v.pipe(
  v.object({
    sell: TokenAmountSchema,
    minOut: TokenAmountSchema,
    expectedOut: TokenAmountSchema,
    fees: v.array(FeeLineSchema),
  }),
  v.check((t) => t.minOut.mint === t.expectedOut.mint, "minimum and expected in other mints"),
  v.check((t) => t.minOut.raw <= t.expectedOut.raw, "minimum above expected"),
  v.check((t) => t.sell.mint !== t.minOut.mint, "sell and buy must differ"),
);

const EscrowPhaseSchema = picklistOf<EscrowPhase>({
  awaiting_fill: true,
  filled: true,
  cancelled: true,
  expired_in_escrow: true,
});

export const OrderSettlementSchema: WireSchema<OrderSettlement> = v.object({
  kind: v.literal("escrow"),
  escrowAccount: text(64),
  orderHash: text(88),
  auctionExpiresAt: UnixMsSchema,
  phase: v.optional(EscrowPhaseSchema),
  fillSignature: v.optional(v.nullable(SignatureSchema)),
});

export const BuildTicketSchema: WireSchema<BuildTicket> = v.object({
  orderId: IdSchema,
  transaction: v.pipe(
    v.string(),
    v.check(
      (tx) => isSingleSignerTransaction(tx, "empty"),
      "not an unsigned single-signer v0 transaction",
    ),
  ),
  offerId: OfferIdSchema,
  provider: ProviderIdSchema,
  terms: OrderTermsSchema,
  checks: v.array(CheckSchema),
  expiresAt: UnixMsSchema,
  lastValidBlockHeight: U64Schema,
  settlement: v.optional(OrderSettlementSchema),
});

const OrderStateSchema = picklistOf<OrderState>({
  built: true,
  submitting: true,
  submitted: true,
  landed: true,
  failed: true,
  expired: true,
});

export const FailureReasonSchema = picklistOf<FailureReason>({
  refused_before_send: true,
  min_not_met: true,
  insufficient_funds: true,
  chain_error: true,
  send_refused: true,
  escrow_cancelled: true,
});

const ReceiptSchema: WireSchema<Receipt> = v.object({ orderId: IdSchema, row: FillRowSchema });

/** GET /api/v1/orders/:id and the submit response. */
export const OrderViewSchema: WireSchema<OrderView> = v.pipe(
  v.object({
    orderId: IdSchema,
    state: OrderStateSchema,
    taker: TakerSchema,
    provider: ProviderIdSchema,
    offerId: OfferIdSchema,
    terms: OrderTermsSchema,
    checks: v.array(CheckSchema),
    signature: v.nullable(SignatureSchema),
    failure: v.nullable(FailureReasonSchema),
    createdAt: UnixMsSchema,
    submittedAt: v.nullable(UnixMsSchema),
    settledAt: v.nullable(UnixMsSchema),
    expiresAt: UnixMsSchema,
    receipt: v.nullable(ReceiptSchema),
    settlement: v.optional(OrderSettlementSchema),
  }),
  v.check((o) => (o.state === "failed") === (o.failure !== null), "failure only when failed"),
  v.check((o) => o.receipt === null || o.state === "landed", "receipt only when landed"),
  v.check((o) => o.receipt === null || o.receipt.orderId === o.orderId, "receipt of another order"),
  v.check((o) => o.state !== "landed" || o.signature !== null, "landed without a signature"),
);

/** POST /api/v1/orders/bundle/submit response. */
export const BundleSubmitResponseSchema: WireSchema<BundleSubmitResponse> = v.object({
  atomic: v.boolean(),
  bundleId: v.nullable(text(128)),
  orders: v.array(OrderViewSchema),
});
