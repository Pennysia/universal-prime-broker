/**
 * Hashflow RFQ provider (hashflow/NOTES.md):
 * - Without a wallet (`taker === null`): fetches the market-maker list (cached 60 s) and
 *   `/price-levels` under the discovery pace gate, pricing indicatively in exact bigint
 *   (`expiresAt: null`, `providerMin = floorAfterSlippage`). Never sends `/rfq` with a stand-in.
 * - With a wallet: requests a firm `/rfq` quote signed for that taker (`expiresAt = quoteExpiry`,
 *   `providerMin = out`).
 * - At build: always requests a fresh firm `/rfq` for the real taker, refuses quotes worse than
 *   the shown floor (`worse_than_shown`) or with < 15 s remaining (`expiring_soon`), and encodes
 *   the single Solana `trade` instruction ourselves (SPL Token mints only).
 */
import { address } from "@solana/kit";
import type { Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import type { Clock, Logger, Secret, Timers } from "@upb/core/model/runtime";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import type { SwapProgramRule } from "@upb/solana/types";
import { takerAccounts, tokenProgramOf } from "../accounts";
import { type HttpCall, type ProviderFailure, providerCall } from "../http-source";
import { BUILD_MAX_WAIT_MS, createPaceGate, type PaceGate, QUOTE_MAX_WAIT_MS } from "../pace";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { authHeaders, checkSource, marketMakersUrl, priceLevelsUrl, rfqBody, rfqUrl } from "./auth";
import { type CheckedRfqQuote, checkBuildFloor, checkFirmRfq, priceFromLevels } from "./check";
import { hashflowBackOffMs, hashflowFailure } from "./errors";
import { parseMarketMakers, parsePriceLevels, parseRfqResponse } from "./parse";
import {
  HASHFLOW_BASE_URL,
  HASHFLOW_DISCOVERY_PACE,
  HASHFLOW_RFQ_PACE,
  MARKET_MAKERS_TTL_MS,
  MIN_FIRM_VALIDITY_MS,
} from "./program";
import { buildTradeInstruction } from "./trade";

export interface HashflowOptions {
  key: Secret;
  source: string;
  clock: Clock;
  timers: Timers | null;
  rules: readonly SwapProgramRule[];
  baseUrl?: string;
}

interface HashflowPayload {
  provider: "hashflow";
  request: QuoteRequest;
  shownOut: Raw;
}

function isPayload(value: unknown): value is HashflowPayload {
  const v = value as Partial<HashflowPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "hashflow" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

type PacedCall =
  | { ok: true; json: unknown; startedAt: UnixMs }
  | { ok: false; status: ProviderFailure };

function pairStatus(request: QuoteRequest): ProviderFailure | null {
  const sellProg = tokenProgramOf(request.sell);
  const buyProg = tokenProgramOf(request.buy);
  if (sellProg === null || buyProg === null) return "unavailable";
  if (sellProg !== TOKEN_PROGRAM || buyProg !== TOKEN_PROGRAM) return "no_route";
  return null;
}

function refuse(
  log: Logger,
  failed: { status: ProviderFailure; reason: string },
): { ok: false; status: ProviderFailure } {
  log.warn("quote.refused", { provider: "hashflow", reason: failed.reason });
  return { ok: false, status: failed.status };
}

function toQuote(
  request: QuoteRequest,
  fields: {
    out: Raw;
    providerMin: Raw;
    route: RouteHop[];
    routeHash: string;
    quotedAt: UnixMs;
    expiresAt: UnixMs | null;
  },
): QuoteResult {
  const payload: HashflowPayload = { provider: "hashflow", request, shownOut: fields.out };
  return {
    ok: true,
    quote: {
      provider: "hashflow",
      ...fields,
      fees: [],
      providerImpactPct: null,
      payload,
    },
  };
}

export function createHashflowProvider(options: HashflowOptions): Provider {
  const base = options.baseUrl ?? HASHFLOW_BASE_URL;
  const source = checkSource(options.source);
  const headers = authHeaders(options.key);
  const paceDeps = { clock: options.clock, timers: options.timers };
  const discoveryGate = createPaceGate(HASHFLOW_DISCOVERY_PACE, paceDeps);
  const rfqGate = createPaceGate(HASHFLOW_RFQ_PACE, paceDeps);
  let makersCache: { makers: readonly string[]; fetchedAt: number } | null = null;

  async function callApi(
    gate: PaceGate,
    call: Omit<HttpCall, "provider" | "headers">,
    ctx: ProviderContext,
    maxWaitMs: number,
  ): Promise<PacedCall> {
    const outcome = await gate.acquire(ctx.signal, maxWaitMs);
    if (outcome !== "go") return { ok: false, status: outcome === "aborted" ? "timeout" : outcome };
    const answer = await providerCall(
      { ...call, provider: "hashflow", headers },
      { ...ctx, timers: options.timers },
    );
    if (!answer.ok) {
      if (answer.httpStatus === 429) {
        const backOffMs = hashflowBackOffMs(answer);
        discoveryGate.rateLimited(backOffMs);
        rfqGate.rateLimited(backOffMs);
      }
      return { ok: false, status: hashflowFailure(answer, ctx.log) };
    }
    return { ok: true, json: answer.json, startedAt: answer.startedAt };
  }

  async function getMarketMakers(
    ctx: ProviderContext,
  ): Promise<{ ok: true; makers: readonly string[] } | { ok: false; status: ProviderFailure }> {
    const now = ctx.clock.now();
    if (makersCache !== null && now - makersCache.fetchedAt < MARKET_MAKERS_TTL_MS) {
      return { ok: true, makers: makersCache.makers };
    }
    const answer = await callApi(
      discoveryGate,
      {
        endpoint: "GET /taker/v3/market-makers",
        url: marketMakersUrl(base, source),
        method: "GET",
      },
      ctx,
      QUOTE_MAX_WAIT_MS,
    );
    if (!answer.ok) return answer;
    const parsed = parseMarketMakers(answer.json);
    if (!parsed.ok) return refuse(ctx.log, parsed);
    if (parsed.value.length === 0) return { ok: false, status: "no_route" };
    makersCache = { makers: parsed.value, fetchedAt: ctx.clock.now() };
    return { ok: true, makers: parsed.value };
  }

  async function quoteIndicative(
    request: QuoteRequest,
    ctx: ProviderContext,
  ): Promise<QuoteResult> {
    const makers = await getMarketMakers(ctx);
    if (!makers.ok) return makers;
    const answer = await callApi(
      discoveryGate,
      {
        endpoint: "GET /taker/v3/price-levels",
        url: priceLevelsUrl(base, source, makers.makers, request.sell),
        method: "GET",
      },
      ctx,
      QUOTE_MAX_WAIT_MS,
    );
    if (!answer.ok) return answer;
    const parsed = parsePriceLevels(answer.json, request.sell, request.buy);
    if (!parsed.ok) return refuse(ctx.log, parsed);
    const priced = priceFromLevels(parsed.value, request);
    if (!priced.ok) return refuse(ctx.log, priced);
    return toQuote(request, { ...priced.value, quotedAt: answer.startedAt, expiresAt: null });
  }

  async function requestFirmRfq(
    request: QuoteRequest,
    taker: Wallet,
    ctx: ProviderContext,
    maxWaitMs: number,
    minRemainingMs: number,
  ): Promise<
    { ok: true; rfq: CheckedRfqQuote; startedAt: UnixMs } | { ok: false; status: ProviderFailure }
  > {
    const answer = await callApi(
      rfqGate,
      {
        endpoint: "POST /taker/v3/rfq",
        url: rfqUrl(base),
        method: "POST",
        body: rfqBody(source, request, address(taker)),
      },
      ctx,
      maxWaitMs,
    );
    if (!answer.ok) return answer;
    const parsed = parseRfqResponse(answer.json);
    if (!parsed.ok) return refuse(ctx.log, parsed);
    const checked = checkFirmRfq(parsed.value, request, taker, ctx.clock.now(), minRemainingMs);
    if (!checked.ok) return refuse(ctx.log, checked);
    return { ok: true, rfq: checked.value, startedAt: answer.startedAt };
  }

  return {
    id: "hashflow",
    kind: "rfq",
    needsKey: true,
    needsWallet: false,
    rules: options.rules,
    async quote(request, ctx): Promise<QuoteResult> {
      const pairErr = pairStatus(request);
      if (pairErr !== null) return { ok: false, status: pairErr };
      if (request.taker === null) return quoteIndicative(request, ctx);
      const firm = await requestFirmRfq(request, request.taker, ctx, QUOTE_MAX_WAIT_MS, 0);
      if (!firm.ok) return firm;
      return toQuote(request, { ...firm.rfq, quotedAt: firm.startedAt });
    },
    async build(quote, taker, ctx): Promise<BuildResult> {
      if (!isPayload(quote.payload)) return { ok: false, status: "invalid_response" };
      const { request, shownOut } = quote.payload;
      const pairErr = pairStatus(request);
      if (pairErr !== null) return { ok: false, status: pairErr };
      const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
      if (accounts === null) return { ok: false, status: "unavailable" };

      const firm = await requestFirmRfq(
        request,
        taker,
        ctx,
        BUILD_MAX_WAIT_MS,
        MIN_FIRM_VALIDITY_MS,
      );
      if (!firm.ok) return firm;
      const floorCheck = checkBuildFloor(firm.rfq.out, shownOut, request.slippageBps);
      if (!floorCheck.ok) return refuse(ctx.log, floorCheck);

      const { parsed } = firm.rfq;
      const swap = await buildTradeInstruction(
        {
          sell: request.sell,
          buy: request.buy,
          pool: parsed.pool,
          txid: parsed.txid,
          tokenFromAmount: parsed.baseTokenAmount,
          tokenToAmount: parsed.quoteTokenAmount,
          quoteExpirySec: parsed.quoteExpirySec,
          signature: parsed.signature,
          recoveryId: parsed.recoveryId,
          effectiveTokenFromAmount: request.amount,
        },
        accounts,
      );
      if (swap === null) return { ok: false, status: "no_route" };

      return {
        ok: true,
        parts: {
          swap,
          lookupTables: [],
          quotedOut: firm.rfq.out,
          providerMin: firm.rfq.providerMin,
          cuHint: null,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
