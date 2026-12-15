/**
 * Pure CoinGecko WS `G4` (`OnchainNewToken`) normalizer and bounded in-memory ring buffer
 * for `GET /api/v1/new-tokens/stream`. Enforces strict fail-closed `evaluateTokenGates`
 * (unknown authorities/extensions never default to pass) and 24 h max memory retention.
 */
import type { CgWsNewTokenEvent, CgWsNewTokenEventType } from "@upb/coingecko/ws-parse";
import { isAddress, type Mint, mint as toMint, type UnixMs } from "@upb/core/model/amount";
import type { SourceRef } from "@upb/core/model/observed";
import { type LaunchpadToken, MAX_CACHE_AGE_MS } from "./feed";
import { evaluateTokenGates, type TokenGateThresholds } from "./gates";

export const MAX_RING_EVENTS = 50;
const WS_G4_SOURCE: SourceRef = { id: "coingecko", endpoint: "CG ws G4 OnchainNewToken" };

export type LaunchpadEventKind = CgWsNewTokenEventType | "pool_discovered";
export type LaunchpadStreamTransport = "ws" | "polling";

export interface LaunchpadStreamItem {
  readonly id: string;
  readonly eventType: LaunchpadEventKind;
  readonly token: LaunchpadToken;
  readonly launchpadPoolAddress: string | null;
  readonly ts: UnixMs;
}

function dexForG4(eventType: CgWsNewTokenEventType): string | null {
  if (eventType === "launchpad_graduated") return "pumpswap";
  if (eventType === "launchpad_new") return "pump-fun";
  return null;
}

/** Converts a CoinGecko WS `G4` event into a fail-closed `LaunchpadToken` (unknown authorities stay flagged). */
export function g4EventToLaunchpadToken(
  ev: CgWsNewTokenEvent,
  now: UnixMs,
  thresholds?: Partial<TokenGateThresholds>,
): LaunchpadToken | null {
  if (ev.network !== "solana" || !isAddress(ev.tokenAddress)) return null;
  const targetMint = toMint(ev.tokenAddress);
  const symbol = (ev.symbol ?? "UNKNOWN").slice(0, 32);
  const name = (ev.name ?? symbol).slice(0, 64);
  const poolAddress =
    ev.poolAddress !== null && isAddress(ev.poolAddress)
      ? ev.poolAddress
      : ev.launchpadPoolAddress !== null && isAddress(ev.launchpadPoolAddress)
        ? ev.launchpadPoolAddress
        : targetMint;
  const gates = evaluateTokenGates(
    {
      mint: targetMint,
      symbol,
      name,
      program: "unknown",
      mintAuthority: undefined,
      freezeAuthority: undefined,
      extensions: undefined,
      liquidityUsd: null,
      top10HoldersPct: null,
      advisoryStatus: null,
    },
    thresholds,
  );
  return {
    mint: targetMint,
    symbol,
    name,
    poolAddress,
    dex: dexForG4(ev.eventType),
    program: "unknown",
    priceUsd: null,
    liquidityUsd: null,
    volume24hUsd: null,
    fdvUsd: null,
    holders: null,
    top10HoldersPct: null,
    mintAuthority: undefined,
    freezeAuthority: undefined,
    extensions: undefined,
    advisoryStatus: null,
    createdAt: ev.ts,
    observedAt: now,
    fetchedAt: now,
    source: WS_G4_SOURCE,
    gates,
  };
}

export interface StreamRingBuffer {
  push(item: LaunchpadStreamItem, now: UnixMs): void;
  recent(now: UnixMs): readonly LaunchpadStreamItem[];
  findByMint(mint: Mint, now: UnixMs): LaunchpadToken | null;
}

/** Bounded memory-only ring buffer (<= 50 items, evicts > 24 h; never persisted to disk). */
export function createStreamRingBuffer(maxEvents = MAX_RING_EVENTS): StreamRingBuffer {
  const ring: LaunchpadStreamItem[] = [];
  const prune = (now: UnixMs): void => {
    const cutoff = now - MAX_CACHE_AGE_MS;
    for (let i = ring.length - 1; i >= 0; i -= 1) {
      if ((ring[i]?.ts ?? 0) < cutoff) ring.splice(i, 1);
    }
    if (ring.length > maxEvents) ring.length = maxEvents;
  };
  return {
    push(item, now) {
      const idx = ring.findIndex((r) => r.id === item.id);
      if (idx !== -1) ring.splice(idx, 1);
      ring.unshift(item);
      prune(now);
    },
    recent(now) {
      prune(now);
      return [...ring];
    },
    findByMint(targetMint, now) {
      prune(now);
      return ring.find((item) => item.token.mint === targetMint)?.token ?? null;
    },
  };
}
