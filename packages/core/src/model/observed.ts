/**
 * Every value we did not compute ourselves is an Observed<T>: what it is, where it came from,
 * the source's own time and when we received it. Each consumer names its maximum age from
 * MAX_AGE_MS; an unknown age is never usable.
 */
import type { UnixMs } from "./amount";
import type { ProviderId } from "./offer";

export type SourceId = "coingecko" | "geckoterminal" | "solana-rpc" | ProviderId;

export interface SourceRef {
  id: SourceId;
  /** Endpoint template, e.g. "GT pool OHLCV minute". Never a URL with parameters or keys. */
  endpoint: string;
}

export interface Observed<T> {
  value: T;
  source: SourceRef;
  /** The source's own time; null when the source gives none. */
  observedAt: UnixMs | null;
  /** When we received it. */
  fetchedAt: UnixMs;
}

/** One reviewed table of maximum ages (ms); each consumer names its row. */
export const MAX_AGE_MS = {
  /** "vs market" counts as known for the Shop risk gate. */
  shopGate: 60_000,
  /** Shown greyed between shopGate and this. */
  shopDisplay: 5 * 60_000,
  /** SOL fees converted into the output mint for netOut. */
  feeConversion: 10 * 60_000,
  /** Report reference age upper bound, 1-second candles. */
  report1s: 30_000,
  /** Report reference age upper bound, minute candles. */
  report1m: 180_000,
  /** Prior-trade fallback. */
  reportTrade: 600_000,
} as const;

export type MaxAgeKey = keyof typeof MAX_AGE_MS;

/** A candle is final only this long after it ended (live-measured; see docs/spikes). */
export const INDEX_LAG_MS = 120_000;
