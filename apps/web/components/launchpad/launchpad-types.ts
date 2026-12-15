/**
 * Client wire types for `/api/v1/new-tokens/stream` SSE and `/api/v1/new-tokens/:mint?probe=1`.
 */
import type { LaunchpadToken } from "../markets/types";

export type LaunchpadEventKind =
  | "launchpad_new"
  | "launchpad_graduated"
  | "dex_new"
  | "pool_discovered";

export type LaunchpadStreamTransport = "ws" | "polling";
export type LaunchpadStreamStatus = "connecting" | "live" | "stale" | "offline";

export interface LaunchpadStreamItem {
  readonly id: string;
  readonly eventType: LaunchpadEventKind;
  readonly token: LaunchpadToken;
  readonly launchpadPoolAddress: string | null;
  readonly ts: number;
}

export interface LaunchpadStreamSnapshot {
  readonly status: LaunchpadStreamStatus;
  readonly transport: LaunchpadStreamTransport | null;
  readonly items: readonly LaunchpadStreamItem[];
  readonly lastEventAt: number | null;
}

export interface ExecutableQuoteProbe {
  readonly executable: boolean;
  readonly sizeUsd: number;
  readonly quoteMint: string;
  readonly amountInRaw: string;
  readonly outRaw: string | null;
  readonly winningVenue: string | null;
  readonly routeHops: number | null;
  readonly impactBps: number | null;
  readonly providersTried: number;
  readonly providersQuoted: number;
  readonly reason: string | null;
  readonly observedAt: number;
}

export interface NewTokenProbeResponse {
  readonly token: LaunchpadToken | null;
  readonly executableQuote?: ExecutableQuoteProbe;
  readonly observedAt: number;
  readonly source: { readonly id: string; readonly endpoint: string };
}
