/**
 * Report wire schemas: the create request and response, the report view with its fill rows,
 * and the summary whose totals are null (never 0) when no row contributes.
 */
import * as v from "valibot";
import type { CentiBps, Wallet } from "../model/amount";
import type {
  CostClass,
  FillCost,
  FillReference,
  FillRow,
  FillStages,
  ReferenceEvidence,
  ReferenceMethod,
  ReportProgress,
  ReportState,
  ReportSummary,
  ReportView,
  SkipReason,
  TokenLeg,
  Total,
  UnpricedReason,
} from "../model/report";
import {
  AddressSchema,
  CentiBpsSchema,
  CountSchema,
  DecimalsSchema,
  MintSchema,
  picklistOf,
  RawSchema,
  SignatureSchema,
  text,
  U64Schema,
  UnixMsSchema,
  UsdE18Schema,
  WalletSchema,
  type WireSchema,
} from "./primitives";
import {
  ErrorCodeSchema,
  FeeLineSchema,
  IdSchema,
  ObservedPriceSchema,
  PlanIdSchema,
  WindowSchema,
} from "./values";

export interface CreateReportRequest {
  wallet: Wallet;
}

export interface CreateReportResponse {
  reportId: string;
  /** The planner's estimate before the job starts. */
  estimate: { calls: number };
}

/** POST /api/v1/reports. Any address: a report only reads. */
export const CreateReportRequestSchema: WireSchema<CreateReportRequest> = v.strictObject({
  wallet: WalletSchema,
});

export const CreateReportResponseSchema: WireSchema<CreateReportResponse> = v.object({
  reportId: IdSchema,
  estimate: v.object({ calls: CountSchema }),
});

export const ReferenceMethodSchema = picklistOf<ReferenceMethod>({
  pair_1s: true,
  pair_1m: true,
  usd_1s: true,
  usd_1m: true,
  prior_trade: true,
});

export const UnpricedReasonSchema = picklistOf<UnpricedReason>({
  pending: true,
  no_pool: true,
  no_candle: true,
  stale: true,
  thin_pool: true,
  budget: true,
  plan_error: true,
  unsupported_token: true,
  precision: true,
  bad_response: true,
  amount_unsafe: true,
  volatile: true,
  dust: true,
  not_comparable: true,
});

export const SkipReasonSchema = picklistOf<SkipReason>({
  failed_tx: true,
  not_signer: true,
  transfer: true,
  multi_leg: true,
  no_change: true,
  amount_unsafe: true,
});

const CostClassSchema = picklistOf<CostClass>({ cost: true, improvement: true, noise: true });

/** A band is never 0: a zero band would call every difference a cost (C3). */
const BandSchema: WireSchema<CentiBps> = v.pipe(
  CentiBpsSchema,
  v.check((band) => band > 0n, "band must be > 0"),
);

const EvidenceSchema: WireSchema<ReferenceEvidence> = v.object({
  method: ReferenceMethodSchema,
  pools: v.pipe(v.array(AddressSchema), v.minLength(1), v.maxLength(2)),
  tokenParam: v.pipe(v.array(MintSchema), v.maxLength(2)),
  timeframe: v.picklist(["second", "minute", "trade"]),
  lastCandleStart: v.nullable(UnixMsSchema),
  window: WindowSchema,
  distinctPrices: CountSchema,
  steppedBackFrom: v.nullable(SignatureSchema),
});

const FillReferenceSchema: WireSchema<FillReference> = v.object({
  price: ObservedPriceSchema,
  ageUpperS: CountSchema,
  bandCentiBps: v.nullable(BandSchema),
  evidence: EvidenceSchema,
  buyUsd: v.nullable(ObservedPriceSchema),
});

const TokenLegSchema: WireSchema<TokenLeg> = v.object({
  mint: MintSchema,
  raw: RawSchema,
  decimals: DecimalsSchema,
  program: v.picklist(["spl-token", "token-2022"]),
  symbol: v.nullable(text(32)),
});

const StagesSchema: WireSchema<FillStages> = v.object({
  quoteMarket: v.nullable(ObservedPriceSchema),
  quoted: v.nullable(RawSchema),
  builtMin: v.nullable(RawSchema),
  simulated: v.nullable(RawSchema),
  landed: RawSchema,
});

const CostSchema: WireSchema<FillCost> = v.object({
  marketOut: v.nullable(RawSchema),
  vsMarketCentiBps: v.nullable(CentiBpsSchema),
  costUsd: v.nullable(UsdE18Schema),
  feesUsd: v.nullable(UsdE18Schema),
  lowerBoundCentiBps: v.nullable(CentiBpsSchema),
  class: v.nullable(CostClassSchema),
});

export const FillRowSchema: WireSchema<FillRow> = v.object({
  signature: SignatureSchema,
  slot: U64Schema,
  blockTime: UnixMsSchema,
  wallet: WalletSchema,
  via: v.picklist(["upb", "external"]),
  sell: TokenLegSchema,
  buy: TokenLegSchema,
  venue: v.object({ programs: v.array(AddressSchema), label: text(64) }),
  stages: StagesSchema,
  fees: v.array(FeeLineSchema),
  landedNet: v.nullable(RawSchema),
  reference: v.nullable(FillReferenceSchema),
  unpricedReason: v.nullable(UnpricedReasonSchema),
  cost: CostSchema,
  flags: v.array(v.picklist(["anomalous", "own_trade_in_window"])),
  poolVolumeSharePct: v.optional(
    v.nullable(
      v.pipe(
        v.number(),
        v.finite(),
        v.check((n) => n > 0, "poolVolumeSharePct must be > 0 or null"),
      ),
    ),
  ),
});

const TotalSchema: WireSchema<Total> = v.object({ value: UsdE18Schema, rows: CountSchema });

export const ReportSummarySchema: WireSchema<ReportSummary> = v.object({
  scanned: v.object({
    signatures: CountSchema,
    swaps: CountSchema,
    skipped: v.record(SkipReasonSchema, CountSchema),
  }),
  priced: CountSchema,
  unpriced: v.record(UnpricedReasonSchema, CountSchema),
  cost: v.nullable(TotalSchema),
  improvement: v.nullable(TotalSchema),
  net: v.nullable(TotalSchema),
  noise: v.nullable(TotalSchema),
  bandWorstCase: v.nullable(TotalSchema),
  fees: v.nullable(TotalSchema),
  medianCentiBps: v.nullable(CentiBpsSchema),
  notionalWeightedCentiBps: v.nullable(CentiBpsSchema),
  worst: v.nullable(v.object({ signature: SignatureSchema, lowerBoundCentiBps: CentiBpsSchema })),
  methods: v.record(ReferenceMethodSchema, CountSchema),
  plan: PlanIdSchema,
  window: WindowSchema,
  limits: v.object({ maxSwaps: CountSchema, days: CountSchema }),
});

const ReportStateSchema = picklistOf<ReportState>({
  queued: true,
  running: true,
  done: true,
  failed: true,
});

const ProgressSchema: WireSchema<ReportProgress> = v.object({
  done: CountSchema,
  total: v.nullable(CountSchema),
  estimateCalls: CountSchema,
  nextPriceAt: v.nullable(UnixMsSchema),
});

/** GET /api/v1/reports/:id. */
export const ReportViewSchema: WireSchema<ReportView> = v.object({
  reportId: IdSchema,
  wallet: WalletSchema,
  plan: PlanIdSchema,
  state: ReportStateSchema,
  progress: ProgressSchema,
  rows: v.array(FillRowSchema),
  summary: v.nullable(ReportSummarySchema),
  error: v.nullable(ErrorCodeSchema),
  createdAt: UnixMsSchema,
});
