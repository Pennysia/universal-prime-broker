/** Real-time Perps preview evaluator and SSE stream (`GET /api/v1/perps/preview/stream`). */
import type { DerivativesLoader } from "@upb/coingecko/endpoints/derivatives";
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import { errorOf } from "../../http/respond";
import type { Ctx } from "../../http/types";
import type { PerpsOrderbookHub } from "./book-hub";
import { applyLiveL2ToMarket } from "./book-merge";
import { annotatePreviewsWithCexEdge, loadCexSnapshot } from "./cex-basis";
import { rankAndAnnotatePreviews, summarizeGuardrails, validatePerpsOrder } from "./guardrails";
import { type PerpsConfigSource, resolvePerpsConfig } from "./module";
import { type L2PerpsVenueId, normalizeBookSymbol, type PerpsOrderbookResponse } from "./orderbook";
import {
  L2_PERPS_VENUES,
  type PerpsGuardrailsSummary,
  type PerpsMarket,
  type PerpsOrderInput,
  type PerpsOrderPreview,
  type PerpsRefusalCode,
  type PerpsVenueId,
} from "./types";
import type { PerpsVenueRegistry } from "./venues";

export const MAX_PREVIEW_SSE_CLIENTS = 100;
export const PREVIEW_SSE_POLL_MS = 2_500;
export const PREVIEW_SSE_WS_MIN_EMIT_MS = 800;
export const PREVIEW_SSE_HEARTBEAT_MS = 15_000;
export const PREVIEW_SSE_MAX_LIFETIME_MS = 5 * 60_000;
export const PREVIEW_SSE_RETRY_MS = 2_000;
const encoder = new TextEncoder();
const encodeSse = (e: string, d: unknown) =>
  encoder.encode(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`);
const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache, no-transform",
  "x-accel-buffering": "no",
} as const;

export interface PerpsPreviewEvalDeps {
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsConfigSource;
  readonly derivatives?: DerivativesLoader;
  readonly bookHub?: PerpsOrderbookHub;
}

export type PerpsPreviewEvalResult =
  | {
      readonly ok: true;
      readonly payload: {
        readonly previews: readonly PerpsOrderPreview[];
        readonly refusals: readonly {
          readonly venue: PerpsVenueId;
          readonly code: PerpsRefusalCode;
          readonly reason: string;
        }[];
        readonly guardrails: PerpsGuardrailsSummary;
        readonly observedAt: UnixMs;
      };
    }
  | {
      readonly ok: false;
      readonly kind: "unavailable" | "policy_refused" | "upstream_unavailable" | "not_found";
      readonly detail: Record<string, string>;
    };

function resolveMarketWithBook(
  market: PerpsMarket,
  input: PerpsOrderInput,
  bookHub?: PerpsOrderbookHub,
) {
  if (!bookHub || !(L2_PERPS_VENUES as readonly string[]).includes(market.venue))
    return { market, impactBps: null };
  const bookSym = normalizeBookSymbol(market.symbol);
  const live = bookSym ? bookHub.venueBook(bookSym, market.venue as L2PerpsVenueId) : null;
  const col = Number(input.collateralUsd);
  return applyLiveL2ToMarket(
    market,
    input.side,
    Number.isFinite(col) && col > 0 ? col * input.leverage : 0,
    live,
  );
}

export async function evaluatePerpsPreview(
  deps: PerpsPreviewEvalDeps,
  input: PerpsOrderInput,
  now: UnixMs,
  signal: AbortSignal,
): Promise<PerpsPreviewEvalResult> {
  const config = resolvePerpsConfig(deps.config);
  if (config.ordersPaused === true)
    return { ok: false, kind: "unavailable", detail: { reason: "orders_paused" } };
  if (!config.perpsEnabled)
    return { ok: false, kind: "unavailable", detail: { reason: "perps_disabled" } };
  const targetVenues = input.venue !== undefined ? [input.venue] : config.allowedVenues;
  if (input.venue !== undefined && !config.allowedVenues.includes(input.venue)) {
    return {
      ok: false,
      kind: "policy_refused",
      detail: { code: "venue_not_allowed", reason: `Venue '${input.venue}' is not enabled` },
    };
  }
  if (targetVenues.length === 0) {
    return {
      ok: false,
      kind: "policy_refused",
      detail: { code: "venue_not_allowed", reason: "No perpetuals venues are currently enabled" },
    };
  }
  const [results, cex] = await Promise.all([
    deps.venues.listAll(signal, targetVenues),
    loadCexSnapshot(deps.derivatives, now),
  ]);
  const matching: { readonly market: PerpsMarket; readonly impactBps: number | null }[] = [];
  let venueSuccesses = 0;
  for (const r of results) {
    if (!r.ok) continue;
    venueSuccesses++;
    for (const m of r.markets) {
      if (m.symbol === input.symbol) matching.push(resolveMarketWithBook(m, input, deps.bookHub));
    }
  }
  if (venueSuccesses === 0) {
    return {
      ok: false,
      kind: "upstream_unavailable",
      detail: { reason: "all_perps_venues_unavailable" },
    };
  }
  if (matching.length === 0)
    return { ok: false, kind: "not_found", detail: { reason: "market_not_found" } };
  const valid: PerpsOrderPreview[] = [];
  const refusals: { venue: PerpsVenueId; code: PerpsRefusalCode; reason: string }[] = [];
  for (const { market, impactBps } of matching) {
    const res = validatePerpsOrder(input, market, config, now);
    if (!res.ok) {
      refusals.push({ venue: market.venue, code: res.code, reason: res.reason });
      continue;
    }
    const p = res.preview;
    if (impactBps !== null && impactBps >= 0) {
      const adj = Math.max(0, p.allInCostBps - (p.priceImpactBps ?? 0) + impactBps);
      valid.push({ ...p, priceImpactBps: impactBps, allInCostBps: Math.round(adj * 100) / 100 });
    } else valid.push(p);
  }
  const ranked = rankAndAnnotatePreviews(valid);
  const previews =
    cex.observedAt !== null
      ? annotatePreviewsWithCexEdge(ranked, cex.tickers, cex.observedAt, now)
      : ranked;
  const firstRefusal = refusals[0];
  if (previews.length === 0 && firstRefusal) {
    return {
      ok: false,
      kind: "policy_refused",
      detail: { code: firstRefusal.code, reason: firstRefusal.reason },
    };
  }
  return {
    ok: true,
    payload: { previews, refusals, guardrails: summarizeGuardrails(config), observedAt: now },
  };
}

export interface PerpsPreviewStreamDeps extends PerpsPreviewEvalDeps {
  readonly clock: Clock;
  readonly timers: Timers;
  readonly log: Logger;
  readonly maxClients?: number;
  readonly pollMs?: number;
}

export interface PerpsPreviewStreamService {
  stream(ctx: Pick<Ctx<unknown, unknown>, "req" | "signal">, input: PerpsOrderInput): Response;
  clientCount(): number;
  closeAll(): void;
}

export function createPerpsPreviewStreamService(
  deps: PerpsPreviewStreamDeps,
): PerpsPreviewStreamService {
  const { clock, timers, log, bookHub } = deps;
  const maxClients = deps.maxClients ?? MAX_PREVIEW_SSE_CLIENTS;
  const pollMs = deps.pollMs ?? PREVIEW_SSE_POLL_MS;
  const activeClosers = new Set<(reason: string) => void>();

  function stream(
    ctx: Pick<Ctx<unknown, unknown>, "req" | "signal">,
    input: PerpsOrderInput,
  ): Response {
    if (activeClosers.size >= maxClients)
      return errorOf("unavailable", { reason: "stream_limit_reached" });
    let closeFn: ((reason: string) => void) | null = null;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let inFlight = false;
        let lastWsEmit = 0;
        let lastDigest = "";
        const openedAt = clock.now();
        let unsubBook: (() => void) | null = null;
        let pollTimer: TimerHandle | null = null;
        let hbTimer: TimerHandle | null = null;
        let lifeTimer: TimerHandle | null = null;
        const abort = new AbortController();
        const send = (chunk: Uint8Array) => {
          if (closed) return;
          try {
            controller.enqueue(chunk);
          } catch {
            close("enqueue_failed");
          }
        };
        const onAbort = () => close("client_aborted");
        const close = (reason: string) => {
          if (closed) return;
          closed = true;
          activeClosers.delete(close);
          abort.abort();
          unsubBook?.();
          unsubBook = null;
          if (pollTimer) timers.clearInterval(pollTimer);
          if (hbTimer) timers.clearInterval(hbTimer);
          if (lifeTimer) timers.clearTimeout(lifeTimer);
          ctx.signal.removeEventListener("abort", onAbort);
          ctx.req.signal.removeEventListener("abort", onAbort);
          log.info("http.perps_preview_stream_closed", {
            symbol: input.symbol,
            reason,
            ms: Math.max(0, clock.now() - openedAt),
          });
          try {
            controller.close();
          } catch {}
        };
        closeFn = close;
        activeClosers.add(close);
        if (ctx.signal.aborted || ctx.req.signal.aborted) return close("client_aborted");
        ctx.signal.addEventListener("abort", onAbort, { once: true });
        ctx.req.signal.addEventListener("abort", onAbort, { once: true });
        send(encoder.encode(`retry: ${PREVIEW_SSE_RETRY_MS}\n\n`));

        const push = (force = false) => {
          if (closed || inFlight) return;
          inFlight = true;
          void evaluatePerpsPreview(deps, input, clock.now(), abort.signal)
            .then((res) => {
              if (closed) return;
              if (!res.ok)
                return send(encodeSse("preview_error", { code: res.kind, ...res.detail }));
              const digest = JSON.stringify([
                res.payload.previews.map((x) => [
                  x.venue,
                  x.entryPriceUsd,
                  x.estimatedFeeUsd,
                  x.fundingHourlyBps,
                  x.estLiquidationPriceUsd,
                ]),
                res.payload.refusals,
              ]);
              if (force || digest !== lastDigest) {
                lastDigest = digest;
                send(encodeSse("preview", res.payload));
              }
            })
            .catch(() => {})
            .finally(() => {
              inFlight = false;
            });
        };

        push(true);
        const bookSym = normalizeBookSymbol(input.symbol);
        if (bookHub && bookSym) {
          unsubBook = bookHub.subscribe(bookSym, undefined, (_b: PerpsOrderbookResponse) => {
            const now = clock.now();
            if (now - lastWsEmit < PREVIEW_SSE_WS_MIN_EMIT_MS) return;
            lastWsEmit = now;
            push(false);
          });
        }
        pollTimer = timers.setInterval(() => push(false), pollMs);
        const sendHb = () => send(encodeSse("heartbeat", { ts: clock.now() }));
        hbTimer = timers.setInterval(sendHb, PREVIEW_SSE_HEARTBEAT_MS);
        lifeTimer = timers.setTimeout(() => close("max_lifetime"), PREVIEW_SSE_MAX_LIFETIME_MS);
      },
      cancel: () => closeFn?.("client_cancelled"),
    });
    return new Response(body, { status: 200, headers: SSE_HEADERS });
  }
  return {
    stream,
    clientCount: () => activeClosers.size,
    closeAll: () => {
      for (const c of [...activeClosers]) c("shutdown");
    },
  };
}
