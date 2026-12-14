/**
 * What each service offers the others (lead-owned; changed only by a `contract:` mini-PR).
 * A service reaches another only through these interfaces, resolved at runtime.
 */

import type { Attribution, PlanState } from "@upb/coingecko/types";
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import type {
  Offer,
  ProviderId,
  ProviderStatus,
  QuoteBook,
  QuoteRequest,
} from "@upb/core/model/offer";
import type {
  Check,
  FailureReason,
  OrderSettlement,
  OrderState,
  OrderTerms,
  OrderView,
  Receipt,
} from "@upb/core/model/order";
import type { FillStages, PlanId, ReportView } from "@upb/core/model/report";
import type { ProviderQuote } from "@upb/sources/types";

export interface MetaInfo {
  plan: PlanState;
  providers: { id: ProviderId; enabled: boolean; needsKey: boolean }[];
  capabilities: { sender: boolean; secondCandles: boolean };
  attribution: Attribution[];
}

export interface MetaApi {
  meta(): MetaInfo;
}

/** Server-only: an offer as quoted, with what build needs. Never serialised to clients. */
export interface QuotedOffer {
  offer: Offer;
  request: QuoteRequest;
  providerQuote: ProviderQuote;
  book: Pick<QuoteBook, "quoteId" | "reference" | "createdAt">;
}

export interface PrioritySample {
  microLamportsPerCu: bigint;
  at: UnixMs;
}

export interface QuoteApi {
  quote(request: QuoteRequest, signal: AbortSignal): Promise<QuoteBook>;
  /** null when the quote is gone or past its expiry (→ quote_expired). */
  loadQuotedOffer(quoteId: string, offerId: string, now: UnixMs): QuotedOffer | null;
  /** Build reports its fee sample so later quotes estimate priority fees (≤ 60 s old). */
  recordPrioritySample(sample: PrioritySample): void;
  providerStatus(id: ProviderId): ProviderStatus | null;
}

export interface OrdersApi {
  get(orderId: string): OrderView | null;
  /** For via-UPB report rows. */
  findBySignature(signature: string): OrderView | null;
}

export interface ReportApi {
  get(reportId: string): ReportView | null;
  start(wallet: Wallet, now: UnixMs): Promise<{ reportId: string; estimateCalls: number }>;
}

export interface ServiceApis {
  meta: MetaApi;
  quote: QuoteApi;
  orders: OrdersApi;
  report: ReportApi;
}

/* ---------- stores (in-memory now; a SQL adapter later passes the same suites) ---------- */

export interface StoredOrder {
  id: string;
  state: OrderState;
  taker: Wallet;
  offer: Offer;
  terms: OrderTerms;
  checks: Check[];
  /** The exact message bytes the wallet must sign. */
  message: Uint8Array;
  lastValidBlockHeight: bigint;
  createdAt: UnixMs;
  expiresAt: UnixMs;
  /** Written by claimSubmit before anything is sent. */
  signature: string | null;
  signedWire: Uint8Array | null;
  submittedAt: UnixMs | null;
  settledAt: UnixMs | null;
  failure: FailureReason | null;
  stages: Omit<FillStages, "landed">;
  receipt: Receipt | null;
  /** Present only for async on-chain escrow intent orders (omitted for atomic swaps). */
  settlement?: OrderSettlement;
}

export type ClaimResult =
  | { ok: true; order: StoredOrder }
  | { ok: false; reason: "not_found" | "expired" | "state"; order: StoredOrder | null };

export interface OrderStore {
  put(order: StoredOrder): void;
  get(id: string): StoredOrder | null;
  findBySignature(signature: string): StoredOrder | null;
  /**
   * One synchronous compare-and-set: built → submitting while expiresAt > now, writing the
   * signature and signed bytes. Atomic within one process.
   */
  claimSubmit(id: string, now: UnixMs, signature: string, signedWire: Uint8Array): ClaimResult;
  update(id: string, change: (order: StoredOrder) => StoredOrder): StoredOrder | null;
  /** submitting or submitted, for the settler. */
  inFlight(): StoredOrder[];
}

export interface StoredReport {
  view: ReportView;
  plan: PlanId;
  finishedAt: UnixMs | null;
}

export interface ReportStore {
  put(report: StoredReport): void;
  get(id: string): StoredReport | null;
  /** A finished report for the same (wallet, plan) newer than maxAgeMs, for reuse. */
  findRecent(wallet: Wallet, plan: PlanId, now: UnixMs, maxAgeMs: number): StoredReport | null;
  update(id: string, change: (report: StoredReport) => StoredReport): StoredReport | null;
}
