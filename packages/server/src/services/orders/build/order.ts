/**
 * POST /api/v1/orders, end to end (design 3.5; no candidate fall-through):
 *
 *   loadQuotedOffer(quoteId, offerId)     409 quote_expired if gone or past expiresAt
 *   → requote: provider.build             409 offer_unavailable if its minimum < our floor
 *   → prepare: one batched read, compose, policy, ONE simulation
 *   → issueTicket: effects, checks, store the exact bytes, ticket
 *
 * Both legs come from the reviewed token list (their token programs and decimals are never
 * guessed). The compute-unit price measured on the way is handed to the quote service.
 */
import type { BuildRequest } from "@upb/core/contract/order";
import type { Lamports, Mint, UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { BuildTicket } from "@upb/core/model/order";
import type { Clock, FetchFn, Logger } from "@upb/core/model/runtime";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { tokenProgramOf } from "@upb/solana/tx/ata";
import type { Leg } from "@upb/solana/tx/compose";
import type { Rpc } from "@upb/solana/types";
import type { ProviderRegistry } from "@upb/sources/types";
import type { OrderStore, QuoteApi } from "../../../apis";
import type { RandomFn } from "../../../module";
import type { ContextBook } from "../context";
import type { LegResolver } from "./mint-leg";
import { prepare } from "./pipeline";
import { requote } from "./requote";
import type { BlockhashReader } from "./rpc-cache";
import { issueTicket } from "./ticket";

export interface BuildDeps {
  /** Resolved per call (services are wired after every module is created). */
  quote: () => Pick<QuoteApi, "loadQuotedOffer" | "recordPrioritySample">;
  providers: Pick<ProviderRegistry, "get">;
  rpc: Pick<
    Rpc,
    | "getLatestBlockhash"
    | "getMultipleAccounts"
    | "getRecentPrioritizationFees"
    | "simulateTransaction"
  >;
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  random: RandomFn;
  senderOn: boolean;
  rent(size: number): Promise<Lamports>;
  latestBlockhash?: BlockhashReader;
  resolveLeg?: LegResolver;
  store: Pick<OrderStore, "put">;
  contexts: Pick<ContextBook, "put">;
}

/** A leg from the reviewed list; a mint that is not on it is never built. */
export function legOf(mint: Mint): Leg {
  const token = reviewedToken(mint);
  if (token === null) throw new ApiError("bad_request", "token not reviewed", { reason: "token" });
  return { mint, program: tokenProgramOf(token.program) };
}

export async function buildOrder(
  deps: BuildDeps,
  request: BuildRequest,
  call: { signal: AbortSignal; now: UnixMs },
): Promise<BuildTicket> {
  const quote = deps.quote();
  const quoted = quote.loadQuotedOffer(request.quoteId, request.offerId, call.now);
  if (quoted === null) throw new ApiError("quote_expired", "The quote has expired");
  const { offer } = quoted;
  const sell =
    deps.resolveLeg !== undefined ? await deps.resolveLeg(offer.sell.mint) : legOf(offer.sell.mint);
  const buy =
    deps.resolveLeg !== undefined ? await deps.resolveLeg(offer.out.mint) : legOf(offer.out.mint);
  const { provider, parts } = await requote(deps.providers, quoted, request.taker, {
    fetch: deps.fetch,
    clock: deps.clock,
    log: deps.log,
    signal: call.signal,
  });
  const prepared = await prepare(
    {
      rpc: deps.rpc,
      clock: deps.clock,
      random: deps.random,
      senderOn: deps.senderOn,
      rent: deps.rent,
      ...(deps.latestBlockhash === undefined ? {} : { latestBlockhash: deps.latestBlockhash }),
      onSample: (sample) => quote.recordPrioritySample(sample),
    },
    {
      taker: request.taker,
      sell,
      buy,
      amount: offer.sell.raw,
      floor: offer.floor.raw,
      parts,
      rules: provider.rules,
    },
  );
  const { ticket } = issueTicket(
    { store: deps.store, contexts: deps.contexts, clock: deps.clock, random: deps.random },
    { prepared, quoted, taker: request.taker },
  );
  deps.log.info("order.built", { provider: provider.id, checks: ticket.checks.length });
  return ticket;
}
