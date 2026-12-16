/**
 * The one quote path (design: "GET /quote providers in parallel → fees → CoinGecko by-mint
 * reference → netOut → rank by net", 0 RPC calls). Equal requests share one load through the
 * cache. The fan-out and the reference run side by side, both bounded by the hard deadline;
 * the book is built from what came back. No surviving offer is `no_offers`, with each
 * provider's status in the detail.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import type { AdminPolicyRules } from "@upb/core/contract/admin";
import { quoteKey } from "@upb/core/contract/quote-key";
import { ApiError } from "@upb/core/model/errors";
import type { ProviderId, ProviderStatus, QuoteBook, QuoteRequest } from "@upb/core/model/offer";
import type { Clock, FetchFn, Logger, Timers } from "@upb/core/model/runtime";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { Address } from "@upb/solana/types";
import type { ProviderRegistry } from "@upb/sources/types";
import type { PrioritySample, QuoteApi } from "../../apis";
import type { RandomFn } from "../../module";
import { buildBook } from "./book";
import { createQuoteCache, type QuoteEntry } from "./cache";
import { fanOut, HARD_DEADLINE_MS } from "./fanout";
import { quoteFees } from "./fees";
import { loadReference } from "./reference";
import type { RentBook } from "./rent";
import { type AsyncTokenLookup, type Pair, requirePair, requirePairAsync } from "./request";

export interface QuoteServiceDeps {
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  timers: Timers;
  random: RandomFn;
  providers: Pick<ProviderRegistry, "list">;
  coingecko: Pick<CoinGecko, "shopPrices">;
  rent: Pick<RentBook, "now">;
  senderOn: boolean;
  /** Optional dynamic token resolver for verified Solana ecosystem tokens beyond REVIEWED_TOKENS. */
  resolveToken?: AsyncTokenLookup;
  /** Optional live operator policy reader for pausedSources and maxSlippageBps. */
  getRules?: () => Pick<AdminPolicyRules, "pausedSources" | "maxSlippageBps">;
}

export interface QuoteService extends QuoteApi {
  clear(): void;
}

/** 128 random bits, base64url (22 characters). */
export function newQuoteId(random: RandomFn): string {
  return `q_${Buffer.from(random(16)).toString("base64url")}`;
}

export function createQuoteService(deps: QuoteServiceDeps): QuoteService {
  const { clock, timers } = deps;
  const cache = createQuoteCache({ clock });
  const lastStatus = new Map<ProviderId, ProviderStatus>();
  /** The newest compute-unit price a build measured; quotes use it while ≤ 60 s old. */
  let sample: PrioritySample | null = null;

  const load = async (
    request: QuoteRequest,
    pair: Pair,
    pausedSources: ReadonlySet<string>,
  ): Promise<QuoteEntry> => {
    // The load belongs to the cache, not to the first caller: a caller that leaves does not
    // cut it short for the others; the hard deadline bounds it for everyone.
    const controller = new AbortController();
    const cap = timers.setTimeout(() => controller.abort(), HARD_DEADLINE_MS);
    try {
      const sell = { mint: request.sell, raw: request.amount };
      const activeProviders =
        pausedSources.size === 0
          ? deps.providers.list()
          : deps.providers.list().filter((p) => !pausedSources.has(p.id.toLowerCase()));
      const tokenPrograms = new Map([
        [pair.sell.mint, pair.sell.program === "token-2022" ? TOKEN_2022_PROGRAM : TOKEN_PROGRAM],
        [pair.buy.mint, pair.buy.program === "token-2022" ? TOKEN_2022_PROGRAM : TOKEN_PROGRAM],
      ] as [typeof pair.sell.mint, Address][]);
      const [fan, market] = await Promise.all([
        fanOut(
          activeProviders,
          request,
          { ...deps, pausedSources, tokenPrograms },
          controller.signal,
        ),
        loadReference(deps, sell, pair, controller.signal),
      ]);
      for (const outcome of fan.outcomes) lastStatus.set(outcome.provider, outcome.status);
      const now = clock.now();
      const built = buildBook({
        quoteId: newQuoteId(deps.random),
        request,
        pair,
        ourFees: quoteFees({
          buy: pair.buy,
          senderOn: deps.senderOn,
          sample,
          rent: deps.rent.now(),
          now,
        }),
        market,
        now,
        quotes: fan.quotes,
        outcomes: fan.outcomes,
      });
      if (built.book === null) {
        const detail: Record<string, string> = {};
        for (const o of built.outcomes) detail[o.provider] = o.status;
        throw new ApiError("no_offers", "no offers", detail);
      }
      return { book: built.book, quotes: built.quotes };
    } finally {
      timers.clearTimeout(cap);
      controller.abort();
    }
  };

  return {
    async quote(request): Promise<QuoteBook> {
      const rules = deps.getRules?.();
      if (rules !== undefined && request.slippageBps > rules.maxSlippageBps) {
        throw new ApiError("policy_refused", "Requested slippage exceeds operator maximum", {
          reason: "max_slippage_exceeded",
          maxSlippageBps: rules.maxSlippageBps,
        });
      }
      const paused =
        rules === undefined
          ? []
          : [
              ...new Set(
                rules.pausedSources.map((s) => s.trim().toLowerCase()).filter((s) => s.length > 0),
              ),
            ].sort();
      const pausedSet = new Set(paused);
      const pair =
        deps.resolveToken !== undefined
          ? await requirePairAsync(request, deps.resolveToken)
          : requirePair(request);
      const key =
        paused.length === 0 ? quoteKey(request) : `${quoteKey(request)}|p=${paused.join(",")}`;
      const entry = await cache.get(key, () => load(request, pair, pausedSet));
      return entry.book;
    },
    /**
     * The offer exactly as quoted, with the provider quote build re-quotes from; null when the
     * quote id or offer id is unknown, or the offer or its book has expired. Orders answers a
     * null with 409 quote_expired and the web re-quotes.
     */
    loadQuotedOffer: (quoteId, offerId, now) => cache.loadQuotedOffer(quoteId, offerId, now),
    /** Build reports the price it measured; an older or malformed sample is ignored. */
    recordPrioritySample(next) {
      const valid = next.microLamportsPerCu >= 0n && Number.isSafeInteger(next.at) && next.at > 0;
      if (valid && (sample === null || next.at >= sample.at)) sample = { ...next };
    },
    providerStatus: (id) => lastStatus.get(id) ?? null,
    clear: () => cache.clear(),
  };
}
