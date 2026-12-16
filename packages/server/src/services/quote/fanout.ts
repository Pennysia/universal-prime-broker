/**
 * Asks every enabled provider at once and never throws. Each provider gets its own abort
 * signal, tied to the request's. The fan-out returns once every provider has answered, or at
 * the soft deadline when at least one quote is in, or at the first quote after it, or at the
 * hard deadline; whoever has not answered then is aborted and recorded as `timeout`. A
 * provider that needs a wallet is not asked without one (`needs_wallet`). Every provider gets
 * a ProviderOutcome; a quote whose basic shape is wrong is `invalid_response`, never ranked.
 *
 * The hard deadline is 2.8 s, not the route's 3.5 s, so the book is still joined, ranked and
 * encoded inside the route deadline instead of the route answering 504 and losing the quotes.
 */
import { type Mint, U64_MAX } from "@upb/core/model/amount";
import type { ProviderOutcome, ProviderStatus, QuoteRequest } from "@upb/core/model/offer";
import type { Clock, FetchFn, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import type { Address } from "@upb/solana/types";
import type { Provider, ProviderQuote, QuoteResult } from "@upb/sources/types";
import { crashFields } from "../../infra/log";

export const SOFT_DEADLINE_MS = 2_600;
export const HARD_DEADLINE_MS = 3_100;

export interface FanoutDeps {
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  timers: Timers;
  /** Live paused spot provider IDs to skip without calling upstream. */
  pausedSources?: ReadonlySet<string>;
  /** On-chain verified token programs for dynamic unreviewed SPL/Token-2022 mints. */
  tokenPrograms?: ReadonlyMap<Mint, Address>;
}

export interface FanoutLimits {
  softMs: number;
  hardMs: number;
}

export interface FanoutResult {
  /** Valid quotes, in provider order. */
  quotes: ProviderQuote[];
  /** One per provider, in provider order. */
  outcomes: ProviderOutcome[];
}

/** The checks every quote must pass whatever its provider (each adapter checks more). */
export function quoteShapeOk(
  quote: ProviderQuote,
  provider: Provider,
  request: QuoteRequest,
): boolean {
  return (
    quote.provider === provider.id &&
    quote.out > 0n &&
    quote.out <= U64_MAX &&
    quote.providerMin >= 0n &&
    quote.providerMin <= quote.out &&
    Number.isSafeInteger(quote.quotedAt) &&
    (quote.expiresAt === null || quote.expiresAt >= quote.quotedAt) &&
    quote.routeHash.length > 0 &&
    quote.route.every((hop) => hop.shareBps >= 0 && hop.shareBps <= 10_000) &&
    // The route must take the sell mint in and give the buy mint out (the request echo).
    (quote.route.length === 0 ||
      (quote.route.some((hop) => hop.inMint === request.sell) &&
        quote.route.some((hop) => hop.outMint === request.buy)))
  );
}

interface Slot {
  provider: Provider;
  controller: AbortController;
  started: number;
  outcome: ProviderOutcome | null;
  quote: ProviderQuote | null;
}

export function fanOut(
  providers: readonly Provider[],
  request: QuoteRequest,
  deps: FanoutDeps,
  signal: AbortSignal,
  limits: FanoutLimits = { softMs: SOFT_DEADLINE_MS, hardMs: HARD_DEADLINE_MS },
): Promise<FanoutResult> {
  const { clock, timers, log, pausedSources } = deps;
  const activeProviders =
    pausedSources !== undefined && pausedSources.size > 0
      ? providers.filter((provider) => !pausedSources.has(provider.id.toLowerCase()))
      : providers;
  const slots: Slot[] = activeProviders.map((provider) => ({
    provider,
    controller: new AbortController(),
    started: clock.now(),
    outcome:
      provider.needsWallet && request.taker === null
        ? { provider: provider.id, status: "needs_wallet", ms: null }
        : null,
    quote: null,
  }));

  return new Promise<FanoutResult>((resolve) => {
    let done = false;
    let softPassed = false;
    const handles: TimerHandle[] = [];

    const finish = () => {
      if (done) return;
      done = true;
      for (const handle of handles) timers.clearTimeout(handle);
      signal.removeEventListener("abort", finish);
      const now = clock.now();
      for (const slot of slots) {
        if (slot.outcome !== null) continue;
        slot.controller.abort();
        slot.outcome = { provider: slot.provider.id, status: "timeout", ms: now - slot.started };
      }
      resolve({
        quotes: slots.flatMap((slot) => (slot.quote === null ? [] : [slot.quote])),
        outcomes: slots.map((slot) => slot.outcome as ProviderOutcome),
      });
    };

    const anyQuote = () => slots.some((slot) => slot.quote !== null);
    const check = () => {
      if (slots.every((slot) => slot.outcome !== null)) finish();
      else if (softPassed && anyQuote()) finish();
    };

    const settle = (slot: Slot, result: QuoteResult) => {
      if (done || slot.outcome !== null) return;
      const ms = clock.now() - slot.started;
      let status: ProviderStatus = result.ok ? "ok" : result.status;
      if (result.ok && !quoteShapeOk(result.quote, slot.provider, request)) {
        status = "invalid_response";
      }
      if (status === "ok" && result.ok) slot.quote = result.quote;
      slot.outcome = { provider: slot.provider.id, status, ms };
      check();
    };

    if (signal.aborted) {
      finish();
      return;
    }
    signal.addEventListener("abort", finish, { once: true });
    handles.push(
      timers.setTimeout(() => {
        softPassed = true;
        check();
      }, limits.softMs),
      timers.setTimeout(finish, limits.hardMs),
    );

    for (const slot of slots) {
      if (slot.outcome !== null) continue;
      const ctx = {
        fetch: deps.fetch,
        clock,
        log,
        signal: AbortSignal.any([signal, slot.controller.signal]),
        ...(deps.tokenPrograms === undefined ? {} : { tokenPrograms: deps.tokenPrograms }),
      };
      let pending: Promise<QuoteResult>;
      try {
        pending = slot.provider.quote(request, ctx);
      } catch (thrown) {
        pending = Promise.reject(thrown);
      }
      pending.then(
        (result) => settle(slot, result),
        (thrown: unknown) => {
          if (done) return;
          log.warn("quote.provider_threw", { provider: slot.provider.id, ...crashFields(thrown) });
          settle(slot, { ok: false, status: "unavailable" });
        },
      );
    }
    check();
  });
}
