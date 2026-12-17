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
import { toDecimalString } from "@upb/core/decimal";
import { MAX_PROTOCOL_FEE_BPS, TOKEN_ACCOUNT_SIZE } from "@upb/core/fees";
import type { Lamports, Mint, UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import type { BuildTicket } from "@upb/core/model/order";
import type { Clock, FetchFn, Logger } from "@upb/core/model/runtime";
import { usable } from "@upb/core/observed";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { tokenProgramOf } from "@upb/solana/tx/ata";
import type { Leg } from "@upb/solana/tx/compose";
import type { ProtocolFeeTransfer, Rpc } from "@upb/solana/types";
import type { ProviderRegistry } from "@upb/sources/types";
import type { OrderStore, QuoteApi, QuotedOffer } from "../../../apis";
import { checkOrderAllowed, WalletDailyTracker } from "../../../infra/ops/controls";
import type { RuntimeAdminConfig } from "../../../infra/ops/runtime-config";
import type { RandomFn } from "../../../module";
import type { ContextBook } from "../context";
import type { LegResolver, ResolvedLeg } from "./mint-leg";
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
  > &
    Partial<Pick<Rpc, "getPriorityFeeEstimate">>;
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
  /** Optional live operator config enforcing pause, source, USD cap, slippage, fee & gasless rules. */
  runtimeConfig?: Pick<RuntimeAdminConfig, "getRules" | "toOperatorControls">;
  /** Rolling 24h per-wallet notional tracker paired with runtimeConfig. */
  walletTracker?: WalletDailyTracker;
}

/** Computes fresh USD notional for a quoted order from its reference price; null fails closed when caps are active. */
export function estimateOrderUsd(
  quoted: QuotedOffer,
  now: UnixMs,
  decimals?: { readonly sell?: number | undefined; readonly buy?: number | undefined },
): number | null {
  const tryLeg = (
    ref: QuotedOffer["book"]["reference"]["sell"],
    amountRaw: bigint,
    mint: Mint,
    resolvedDecimals?: number,
  ): number | null => {
    if (!usable(ref, now, MAX_AGE_MS.shopDisplay)) return null;
    const dec = reviewedToken(mint)?.decimals ?? resolvedDecimals;
    if (dec === undefined) return null;
    const scale = 10n ** BigInt(dec);
    const usdE18 = (amountRaw * ref.value.value) / scale;
    const usd = Number(toDecimalString(usdE18, 18));
    return Number.isFinite(usd) && usd >= 0 ? usd : null;
  };
  return (
    tryLeg(
      quoted.book.reference.sell,
      quoted.offer.sell.raw,
      quoted.offer.sell.mint,
      decimals?.sell,
    ) ??
    tryLeg(quoted.book.reference.buy, quoted.offer.out.raw, quoted.offer.out.mint, decimals?.buy)
  );
}

/** Enforces live operator protocol fee cap (strictly bounded by MAX_PROTOCOL_FEE_BPS = 100). */
export function enforceProtocolFeeCap(
  protocolFee: ProtocolFeeTransfer | undefined,
  sellRaw: bigint,
  floorRaw: bigint,
  maxProtocolFeeBps: number,
): void {
  if (protocolFee === undefined) return;
  const capBps = Math.min(Math.max(0, Math.trunc(maxProtocolFeeBps)), MAX_PROTOCOL_FEE_BPS);
  const base = protocolFee.kind === "output_token" ? floorRaw : sellRaw;
  if (
    protocolFee.amount < 0n ||
    base <= 0n ||
    protocolFee.amount * 10_000n > base * BigInt(capBps)
  ) {
    throw new ApiError("policy_refused", "Protocol fee exceeds operator maximum", {
      reason: "protocol_fee_cap",
      maxProtocolFeeBps: capBps,
    });
  }
}

/** A leg from the reviewed list; a mint that is not on it is never built. */
export function legOf(mint: Mint): ResolvedLeg {
  const token = reviewedToken(mint);
  if (token === null) throw new ApiError("bad_request", "token not reviewed", { reason: "token" });
  return {
    mint,
    program: tokenProgramOf(token.program),
    decimals: token.decimals,
    accountSize: TOKEN_ACCOUNT_SIZE[token.program],
  };
}

export async function buildOrder(
  deps: BuildDeps,
  request: BuildRequest,
  call: { signal: AbortSignal; now: UnixMs; gasless?: boolean },
): Promise<BuildTicket> {
  const liveRules = deps.runtimeConfig?.getRules();
  if (liveRules !== undefined) {
    if (liveRules.ordersPaused) {
      throw new ApiError("unavailable", "Order execution is paused by operator controls", {
        reason: "orders_paused",
      });
    }
    if (call.gasless === true && !liveRules.gaslessEnabled) {
      throw new ApiError("policy_refused", "Gasless sponsorship is disabled by operator controls", {
        reason: "gasless_disabled",
      });
    }
  }
  const quote = deps.quote();
  const quoted = quote.loadQuotedOffer(request.quoteId, request.offerId, call.now);
  if (quoted === null) throw new ApiError("quote_expired", "The quote has expired");
  const { offer } = quoted;
  const sell =
    deps.resolveLeg !== undefined ? await deps.resolveLeg(offer.sell.mint) : legOf(offer.sell.mint);
  const buy =
    deps.resolveLeg !== undefined ? await deps.resolveLeg(offer.out.mint) : legOf(offer.out.mint);
  let orderUsd: number | null = null;
  if (deps.runtimeConfig !== undefined && liveRules !== undefined) {
    if (quoted.request.slippageBps > liveRules.maxSlippageBps) {
      throw new ApiError("policy_refused", "Requested slippage exceeds operator maximum", {
        reason: "max_slippage_exceeded",
        maxSlippageBps: liveRules.maxSlippageBps,
      });
    }
    orderUsd = estimateOrderUsd(quoted, call.now, { sell: sell.decimals, buy: buy.decimals });
    const tracker = deps.walletTracker ?? new WalletDailyTracker();
    const allowed = checkOrderAllowed(deps.runtimeConfig.toOperatorControls(), tracker, {
      wallet: request.taker,
      orderUsd,
      provider: offer.provider,
      now: call.now,
    });
    if (!allowed.ok) {
      throw new ApiError(
        allowed.reason === "orders_paused" ? "unavailable" : "policy_refused",
        allowed.detail,
        { reason: allowed.reason },
      );
    }
  }
  const tokenPrograms = new Map<Mint, Leg["program"]>([
    [sell.mint, sell.program],
    [buy.mint, buy.program],
  ]);
  const { provider, parts } = await requote(deps.providers, quoted, request.taker, {
    fetch: deps.fetch,
    clock: deps.clock,
    log: deps.log,
    signal: call.signal,
    tokenPrograms,
  });
  if (deps.runtimeConfig !== undefined) {
    enforceProtocolFeeCap(
      parts.protocolFee,
      offer.sell.raw,
      offer.floor.raw,
      deps.runtimeConfig.getRules().maxProtocolFeeBps,
    );
  }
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
      ...(buy.accountSize === undefined ? {} : { buyAccountSize: buy.accountSize }),
      amount: offer.sell.raw,
      floor: offer.floor.raw,
      parts,
      rules: provider.rules,
      ...(request.executionMode === undefined ? {} : { executionMode: request.executionMode }),
    },
  );
  const { ticket } = issueTicket(
    { store: deps.store, contexts: deps.contexts, clock: deps.clock, random: deps.random },
    { prepared, quoted, taker: request.taker },
  );
  if (deps.walletTracker !== undefined && orderUsd !== null) {
    deps.walletTracker.record(request.taker, orderUsd, call.now);
  }
  deps.log.info("order.built", { provider: provider.id, checks: ticket.checks.length });
  return ticket;
}
