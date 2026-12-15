/**
 * CoinGecko and GeckoTerminal contracts (lead-owned). One CoinGecko instance owns the plan, the
 * per-host budgets and the caches; every result is either a value or a typed reason.
 */
import type { Mint, Price, PriceE18, Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { Observed, SourceId } from "@upb/core/model/observed";
import type {
  FillReference,
  PlanId,
  ReferenceMethod,
  UnpricedReason,
} from "@upb/core/model/report";

export type CgHost = "coins" | "onchain";

export interface PlanProfile {
  id: PlanId;
  /** api.coingecko.com/api/v3, pro-api.coingecko.com/api/v3 or api.geckoterminal.com/api/v2. */
  baseUrls: Record<CgHost, string>;
  /** On-chain paths keep the /onchain prefix only on keyed hosts. */
  onchainPrefix: "" | "/onchain";
  /** x-cg-demo-api-key or x-cg-pro-api-key; null keyless. */
  keyHeader: "x-cg-demo-api-key" | "x-cg-pro-api-key" | null;
  /** Our own budget per host (keyless counts the two hosts apart). */
  budget: { perMinute: number; perDay: number | null };
  /** Contract addresses per simple/token_price call (keyless: 1, docs/spikes F1). */
  maxAddressesPerPriceCall: number;
  reportMethods: readonly ReferenceMethod[];
  secondCandles: boolean;
  report: { maxSwaps: number; days: number };
  /** "Keyless · minute candles", "Demo · minute candles", "Analyst · 1-second candles". */
  badge: string;
}

export interface CgKeyInfo {
  readonly plan: string | null;
  readonly rateLimitPerMin: number | null;
  readonly monthlyCallCredit: number | null;
  readonly currentTotalMonthlyCalls: number | null;
  readonly currentRemainingMonthlyCalls: number | null;
  readonly observedAt: UnixMs;
}

export type PlanState =
  | { state: "resolved"; profile: PlanProfile; resolvedAt: UnixMs; keyInfo?: CgKeyInfo | null }
  | { state: "unresolved"; since: UnixMs }
  | { state: "error"; reason: "key_rejected" | "wrong_host"; detail: string };

export type CgFailure =
  | "rate_limited"
  | "budget"
  | "not_found"
  | "bad_response"
  | "plan_error"
  | "unreachable";

export type CgResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: CgFailure; retryAt: UnixMs | null };

/** interactive (Shop) may use the whole bucket; report at most 75 % of each minute. */
export type CgPriority = "interactive" | "report";

export interface PoolInfo {
  address: string;
  dex: string;
  base: Mint;
  quote: Mint;
  reserveUsd: string | null;
}

export type Timeframe = "second" | "minute";

export interface CandleQuery {
  pool: string;
  timeframe: Timeframe;
  currency: "usd" | "token";
  /** Sent on every call; the response must name it as its base token (C1). */
  token: Mint;
  /** before_timestamp, ms (sent in seconds). */
  beforeMs: UnixMs;
  /** ≤ 1000 */
  limit: number;
}

/** Timestamps are period STARTS (docs/spikes F3); open is the previous close (F4). */
export interface Candle {
  start: UnixMs;
  open: PriceE18;
  high: PriceE18;
  low: PriceE18;
  close: PriceE18;
  /** Trading volume from index [5] of CoinGecko OHLCV arrays; null when absent or invalid. */
  volume?: number | null;
}

export type OhlcvCandle = Candle;

export interface CandleSeries {
  query: CandleQuery;
  base: Mint;
  quote: Mint | "usd";
  /** Oldest first. */
  candles: Candle[];
  fetchedAt: UnixMs;
}

/** A swap as the pricer needs it, parsed from the chain. */
export interface FillToPrice {
  signature: string;
  wallet: Wallet;
  blockTime: UnixMs;
  sell: { mint: Mint; raw: Raw; decimals: number };
  buy: { mint: Mint; raw: Raw; decimals: number };
  /** Account keys of the transaction, for candidate-pool matching (H1). */
  accountKeys: string[];
}

export interface PriceFillInput {
  fill: FillToPrice;
  /** The wallet's other swaps, to step the reference back before them (C4). */
  ownSwaps: readonly { signature: string; blockTime: UnixMs; mints: readonly Mint[] }[];
  pinnedPools: ReadonlyMap<Mint, string>;
}

export type PriceFillResult =
  | { reference: FillReference; unpricedReason: null; ownTradeInWindow: boolean }
  | { reference: null; unpricedReason: UnpricedReason; retryAt: UnixMs | null };

export interface Attribution {
  text: string;
  href: string;
  where: "trade" | "report" | "drawer" | "footer";
}

export interface CgCounters {
  host: CgHost;
  calls: number;
  rateLimited: number;
  errors: number;
  minuteRemaining: number;
  dayRemaining: number | null;
}

export interface CoinGecko {
  plan(): PlanState;
  /** Live in-memory `/key` quota telemetry on Analyst/Pro; null on keyless/demo or after 24 h. */
  keyInfo?(): CgKeyInfo | null;
  /** USD prices by mint for the Shop; null per mint when unknown. Never synthesized. */
  shopPrices(mints: readonly Mint[]): Promise<ReadonlyMap<Mint, Observed<Price> | null>>;
  tokenPools(mint: Mint, priority: CgPriority): Promise<CgResult<PoolInfo[]>>;
  candles(query: CandleQuery, priority: CgPriority): Promise<CgResult<CandleSeries>>;
  /** The one function that prices a fill (report and receipts). */
  priceFill(input: PriceFillInput): Promise<PriceFillResult>;
  attribution(sources: readonly SourceId[]): Attribution[];
  counters(): readonly CgCounters[];
  start(): Promise<void>;
  stop(): Promise<void>;
}
