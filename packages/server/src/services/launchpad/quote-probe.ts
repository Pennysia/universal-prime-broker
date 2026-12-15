/**
 * Live `$100` USDC executable quote probe for newly discovered launchpad tokens.
 * Queries wallet-free direct/aggregator providers in parallel using exact `bigint` amounts
 * (`100_000_000n` raw USDC = $100), selects the winning venue with highest gross `out`,
 * and fails closed with an explicit reason when no executable route exists.
 * Memory-only short TTL cache (15 s, <= 24 h); never persisted to disk.
 */
import {
  type Mint,
  type Raw,
  mint as toMint,
  raw as toRaw,
  type UnixMs,
} from "@upb/core/model/amount";
import type { ProviderId, ProviderStatus } from "@upb/core/model/offer";
import type { Clock, FetchFn, Logger, Timers } from "@upb/core/model/runtime";
import type { ProviderRegistry } from "@upb/sources/types";

export const PROBE_USDC_MINT: Mint = toMint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const PROBE_NOTIONAL_USD = 100;
export const PROBE_AMOUNT_IN_RAW: Raw = toRaw(100_000_000n);
export const PROBE_SLIPPAGE_BPS = 100;
export const PROBE_TIMEOUT_MS = 4_000;
export const PROBE_CACHE_TTL_MS = 15_000;
const PROBE_CACHE_MAX_ENTRIES = 128;

export interface ExecutableQuoteProbe {
  readonly executable: boolean;
  readonly sizeUsd: number;
  readonly quoteMint: Mint;
  readonly amountInRaw: string;
  readonly outRaw: string | null;
  readonly winningVenue: ProviderId | null;
  readonly routeHops: number | null;
  readonly impactBps: number | null;
  readonly providersTried: number;
  readonly providersQuoted: number;
  readonly reason: string | null;
  readonly observedAt: UnixMs;
}

export interface QuoteProbeDeps {
  readonly providers: ProviderRegistry;
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly timers: Timers;
  readonly log: Logger;
  readonly timeoutMs?: number;
}

export type QuoteProbeFn = (mint: Mint, signal: AbortSignal) => Promise<ExecutableQuoteProbe>;

function failProbe(clock: Clock, reason: string, providersTried = 0): ExecutableQuoteProbe {
  return {
    executable: false,
    sizeUsd: PROBE_NOTIONAL_USD,
    quoteMint: PROBE_USDC_MINT,
    amountInRaw: PROBE_AMOUNT_IN_RAW.toString(),
    outRaw: null,
    winningVenue: null,
    routeHops: null,
    impactBps: null,
    providersTried,
    providersQuoted: 0,
    reason,
    observedAt: clock.now(),
  };
}

function summarizeFailureReason(statuses: readonly Exclude<ProviderStatus, "ok">[]): string {
  if (statuses.length === 0) return "unquoted";
  if (statuses.every((s) => s === "rate_limited" || s === "paced")) return "rate_limited";
  if (statuses.every((s) => s === "timeout")) return "timeout";
  if (statuses.some((s) => s === "no_route")) return "no_route";
  if (statuses.every((s) => s === "needs_key" || s === "needs_wallet")) return "providers_disabled";
  return "upstream_unavailable";
}

function impactToBps(impactPct: number | null): number | null {
  if (impactPct === null || !Number.isFinite(impactPct)) return null;
  return Math.round(impactPct * 100);
}

export function createExecutableQuoteProbe(deps: QuoteProbeDeps): QuoteProbeFn {
  const timeoutMs = deps.timeoutMs ?? PROBE_TIMEOUT_MS;
  const cache = new Map<
    Mint,
    { readonly value: ExecutableQuoteProbe; readonly expiresAt: number }
  >();

  const setCached = (mint: Mint, value: ExecutableQuoteProbe): void => {
    if (cache.has(mint)) cache.delete(mint);
    cache.set(mint, { value, expiresAt: deps.clock.now() + PROBE_CACHE_TTL_MS });
    if (cache.size > PROBE_CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  };

  return async (targetMint, signal) => {
    if (targetMint === PROBE_USDC_MINT) return failProbe(deps.clock, "same_mint");
    const hit = cache.get(targetMint);
    if (hit !== undefined && deps.clock.now() < hit.expiresAt) return hit.value;

    const eligible = deps.providers.list().filter((p) => !p.needsWallet);
    if (eligible.length === 0) return failProbe(deps.clock, "no_wallet_free_providers");

    const controller = new AbortController();
    const timer = deps.timers.setTimeout(() => {
      controller.abort(new DOMException("launchpad quote probe timeout", "TimeoutError"));
    }, timeoutMs);
    const combined = AbortSignal.any([signal, controller.signal]);

    try {
      const settled = await Promise.allSettled(
        eligible.map((provider) =>
          provider.quote(
            {
              sell: PROBE_USDC_MINT,
              buy: targetMint,
              amount: PROBE_AMOUNT_IN_RAW,
              slippageBps: PROBE_SLIPPAGE_BPS,
              taker: null,
            },
            { fetch: deps.fetchFn, clock: deps.clock, log: deps.log, signal: combined },
          ),
        ),
      );

      let best: {
        out: Raw;
        provider: ProviderId;
        hops: number;
        impactBps: number | null;
      } | null = null;
      let providersQuoted = 0;
      const failStatuses: Exclude<ProviderStatus, "ok">[] = [];

      for (const item of settled) {
        if (item.status !== "fulfilled") {
          failStatuses.push(controller.signal.aborted ? "timeout" : "unavailable");
          continue;
        }
        if (!item.value.ok) {
          failStatuses.push(item.value.status);
          continue;
        }
        const q = item.value.quote;
        if (q.out <= 0n) continue;
        providersQuoted += 1;
        if (best === null || q.out > best.out) {
          best = {
            out: q.out,
            provider: q.provider,
            hops: q.route.length,
            impactBps: impactToBps(q.providerImpactPct),
          };
        }
      }

      if (best === null) {
        const reason = summarizeFailureReason(failStatuses);
        const failed = failProbe(deps.clock, reason, eligible.length);
        if (reason === "no_route") setCached(targetMint, failed);
        return failed;
      }

      const result: ExecutableQuoteProbe = {
        executable: true,
        sizeUsd: PROBE_NOTIONAL_USD,
        quoteMint: PROBE_USDC_MINT,
        amountInRaw: PROBE_AMOUNT_IN_RAW.toString(),
        outRaw: best.out.toString(),
        winningVenue: best.provider,
        routeHops: best.hops,
        impactBps: best.impactBps,
        providersTried: eligible.length,
        providersQuoted,
        reason: null,
        observedAt: deps.clock.now(),
      };
      setCached(targetMint, result);
      return result;
    } finally {
      deps.timers.clearTimeout(timer);
    }
  };
}
