/**
 * The fill report: one row per swap, made through us or found on chain. Every ladder stage is
 * GROSS in buy-mint units; stages that do not apply are null; unknown is null with a reason.
 */
import type { CentiBps, Mint, Price, Raw, UnixMs, UsdE18, Wallet } from "./amount";
import type { ErrorCode } from "./errors";
import type { FeeLine } from "./fees";
import type { Observed } from "./observed";

/** keyless; demo = free Demo key; analyst = a key on the pro host (paid plans, hackathon access). */
export type PlanId = "keyless" | "demo" | "analyst";

export type ReferenceMethod = "pair_1s" | "pair_1m" | "usd_1s" | "usd_1m" | "prior_trade";

export type UnpricedReason =
  | "pending"
  | "no_pool"
  | "no_candle"
  | "stale"
  | "thin_pool"
  | "budget"
  | "plan_error"
  | "unsupported_token"
  | "precision"
  | "bad_response"
  | "amount_unsafe"
  /** The reference band is wider than MAX_BAND_CENTI_BPS (decision 0006). */
  | "volatile"
  /** The sell side is worth less than DUST_USD at the reference (decision 0006). */
  | "dust"
  /** |vsMarket| is beyond what a plain swap at that price can show (decision 0006). */
  | "not_comparable";

export type SkipReason =
  | "failed_tx"
  | "not_signer"
  | "transfer"
  | "multi_leg"
  | "no_change"
  | "amount_unsafe";

/** Stored instead of CoinGecko values; enough to refetch the reference. */
export interface ReferenceEvidence {
  method: ReferenceMethod;
  /** One for pair_* and prior_trade, two for usd_*. */
  pools: string[];
  /** The `token=` sent per pool. */
  tokenParam: Mint[];
  timeframe: "second" | "minute" | "trade";
  lastCandleStart: UnixMs | null;
  window: { from: UnixMs; to: UnixMs };
  distinctPrices: number;
  /** Signature of our own earlier swap the reference stepped back from. */
  steppedBackFrom: string | null;
}

export interface FillReference {
  /** Buy per sell (pair) or the ratio of two USD legs. */
  price: Observed<Price>;
  /** blockTime − start of the last candle used: shown as "≤ N s". */
  ageUpperS: number;
  /** Never 0; null means unpricedReason "thin_pool". */
  bandCentiBps: CentiBps | null;
  evidence: ReferenceEvidence;
  /** Only to value the cost in dollars. */
  buyUsd: Observed<Price> | null;
}

export interface TokenLeg {
  mint: Mint;
  raw: Raw;
  decimals: number;
  program: "spl-token" | "token-2022";
  symbol: string | null;
}

export interface FillStages {
  /** upb: CoinGecko by-mint reference at quote time. */
  quoteMarket: Observed<Price> | null;
  /** upb: the chosen offer's gross out. */
  quoted: Raw | null;
  /** upb: the signed on-chain minimum. */
  builtMin: Raw | null;
  /** upb: deliveredBySwap at build. */
  simulated: Raw | null;
  /** deliveredBySwap of the landed transaction. */
  landed: Raw;
}

export type CostClass = "cost" | "improvement" | "noise";

export interface FillCost {
  /** sell.raw converted at the reference. */
  marketOut: Raw | null;
  /** diffCentiBps(landed, marketOut): execution cost, gross; positive = worse. */
  vsMarketCentiBps: CentiBps | null;
  costUsd: UsdE18 | null;
  /** Reported apart, never mixed into execution cost. */
  feesUsd: UsdE18 | null;
  /** vsMarket − band; ranks "worst". */
  lowerBoundCentiBps: CentiBps | null;
  class: CostClass | null;
}

export interface FillRow {
  signature: string;
  slot: bigint;
  blockTime: UnixMs;
  wallet: Wallet;
  via: "upb" | "external";
  sell: TokenLeg;
  buy: TokenLeg;
  venue: { programs: string[]; label: string };
  stages: FillStages;
  /** From the landed transaction. */
  fees: FeeLine[];
  /** landed − Σ wallet-paid non-recoverable fees in buy units. */
  landedNet: Raw | null;
  reference: FillReference | null;
  unpricedReason: UnpricedReason | null;
  cost: FillCost;
  flags: ("anomalous" | "own_trade_in_window")[];
  /**
   * In-memory trade USD size as % of matched pool OHLCV candle USD volume; null when candle
   * volume is absent, <= 0, or units do not match. Never persisted to disk (Rule 13).
   */
  poolVolumeSharePct?: number | null | undefined;
}

/** A sum over rows; a total over no rows is null, never $0.00. */
export interface Total {
  value: UsdE18;
  rows: number;
}

export interface ReportSummary {
  scanned: { signatures: number; swaps: number; skipped: Partial<Record<SkipReason, number>> };
  priced: number;
  unpriced: Partial<Record<UnpricedReason, number>>;
  cost: Total | null;
  improvement: Total | null;
  net: Total | null;
  noise: Total | null;
  /** Linear sum of row bands in USD, labelled "worst case". */
  bandWorstCase: Total | null;
  /** "fees for 38 of 41". */
  fees: Total | null;
  medianCentiBps: CentiBps | null;
  notionalWeightedCentiBps: CentiBps | null;
  worst: { signature: string; lowerBoundCentiBps: CentiBps } | null;
  methods: Partial<Record<ReferenceMethod, number>>;
  plan: PlanId;
  window: { from: UnixMs; to: UnixMs };
  limits: { maxSwaps: number; days: number };
}

export type ReportState = "queued" | "running" | "done" | "failed";

export interface ReportProgress {
  /** Swaps priced or given a reason so far, of `total`. */
  done: number;
  total: number | null;
  /** The planner's estimate before the job started. */
  estimateCalls: number;
  /** When the next CoinGecko call may run (budget wait), or null. */
  nextPriceAt: UnixMs | null;
}

export interface ReportView {
  reportId: string;
  wallet: Wallet;
  plan: PlanId;
  state: ReportState;
  progress: ReportProgress;
  rows: FillRow[];
  /** Null until the first row is in. */
  summary: ReportSummary | null;
  /** Job-level failure (e.g. plan_error); rows keep their own reasons. */
  error: ErrorCode | null;
  createdAt: UnixMs;
}
