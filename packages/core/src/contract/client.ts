/**
 * The typed API client the web uses (and tests use against the server). Every response is
 * parsed by its schema into model types; an error envelope becomes an ApiError, a response
 * that does not parse becomes ClientError("invalid_response"), and a request that never got
 * an answer becomes ClientError("unreachable"). A request body its schema refuses (an
 * off-curve taker, a malformed signed transaction) is never sent: ClientError("invalid_request").
 * An abort by the caller is rethrown as is.
 */

import type { Wallet } from "../model/amount";
import { ApiError, type ErrorCode, type ErrorDetail } from "../model/errors";
import type { QuoteBook, QuoteRequest } from "../model/offer";
import type { BuildTicket, OrderView } from "../model/order";
import type { ReportView } from "../model/report";
import type { FetchFn } from "../model/runtime";
import { type WalletBalances, WalletBalancesSchema } from "./balances";
import { decode, EncodeError, encode } from "./codec";
import { ClientError, ErrorBodySchema, publicMessage } from "./errors";
import { type MarketSnapshot, MarketSnapshotSchema } from "./market";
import { type MetaView, MetaViewSchema } from "./meta";
import {
  type BuildRequest,
  BuildRequestSchema,
  BuildTicketSchema,
  type BundleSubmitRequest,
  BundleSubmitRequestSchema,
  type BundleSubmitResponse,
  BundleSubmitResponseSchema,
  OrderViewSchema,
  type SubmitRequest,
  SubmitRequestSchema,
} from "./order";
import type { WireSchema } from "./primitives";
import { QuoteBookSchema, quoteQuery } from "./quote";
import {
  type CreateReportRequest,
  CreateReportRequestSchema,
  type CreateReportResponse,
  CreateReportResponseSchema,
  ReportViewSchema,
} from "./report";
import { type TokenList, TokenListSchema } from "./tokens";

export interface CallOptions {
  signal?: AbortSignal;
}

export interface ApiClient {
  meta(options?: CallOptions): Promise<MetaView>;
  tokens(options?: CallOptions): Promise<TokenList>;
  market(options?: CallOptions): Promise<MarketSnapshot>;
  balances(owner: Wallet, options?: CallOptions): Promise<WalletBalances>;
  quote(request: QuoteRequest, options?: CallOptions): Promise<QuoteBook>;
  build(request: BuildRequest, options?: CallOptions): Promise<BuildTicket>;
  submit(orderId: string, request: SubmitRequest, options?: CallOptions): Promise<OrderView>;
  submitBundle?(request: BundleSubmitRequest, options?: CallOptions): Promise<BundleSubmitResponse>;
  order(orderId: string, options?: CallOptions): Promise<OrderView>;
  createReport(request: CreateReportRequest, options?: CallOptions): Promise<CreateReportResponse>;
  report(reportId: string, options?: CallOptions): Promise<ReportView>;
}

const PREFIX = "/api/v1";

/**
 * HTTP statuses a reverse proxy or CDN may return with a non-JSON body (HTML, plain text, empty).
 * Mapping these to retryable catalogue codes keeps polling and retry logic working through proxy
 * hiccups instead of treating them as permanent `invalid_response` failures.
 */
const PROXY_ERROR_CODES: Readonly<Record<number, ErrorCode>> = {
  429: "rate_limited",
  502: "upstream_unavailable",
  503: "unavailable",
  504: "deadline_exceeded",
};

function isJsonResponse(response: Response, text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (/\bjson\b/i.test(contentType)) return true;
  return typeof parsed === "object" && parsed !== null;
}

const DELAY_SECONDS = /^\d{1,10}$/;
const HTTP_DATE_CHARS = /^[A-Za-z0-9 ,:-]+$/;

function cleanRetryAfter(headers: Headers): string | null {
  const value = headers.get("retry-after");
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 128) return null;
  if (DELAY_SECONDS.test(trimmed)) return trimmed;
  if (
    HTTP_DATE_CHARS.test(trimmed) &&
    /[A-Za-z]/.test(trimmed) &&
    Number.isFinite(Date.parse(trimmed))
  ) {
    return trimmed;
  }
  return null;
}

function proxyError(response: Response, text: string): ApiError | null {
  const code = PROXY_ERROR_CODES[response.status];
  if (code === undefined || isJsonResponse(response, text)) return null;
  const retryAfter = cleanRetryAfter(response.headers);
  const detail: ErrorDetail | undefined = retryAfter === null ? undefined : { retryAfter };
  return new ApiError(code, publicMessage(code), detail);
}

/** A request body, encoded only inside the call so a refusal rejects the promise. */
function body<T>(schema: WireSchema<T>, value: T): () => string {
  return () => {
    try {
      return encode(schema, value);
    } catch (error) {
      if (error instanceof EncodeError) throw new ClientError("invalid_request", null);
      throw error;
    }
  };
}

function aborted(error: unknown, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true || (error instanceof Error && error.name === "AbortError");
}

/**
 * `base` is the API origin ("" in the browser, where /api/* is same-origin; an absolute
 * origin on the server and in tests).
 */
export function createApiClient(fetchFn: FetchFn, base: string): ApiClient {
  const origin = base.replace(/\/+$/, "");

  async function call<T>(
    schema: WireSchema<T>,
    path: string,
    options: CallOptions | undefined,
    encodeBody?: () => string,
  ): Promise<T> {
    const body = encodeBody?.();
    const init: RequestInit = {
      method: body === undefined ? "GET" : "POST",
      headers:
        body === undefined
          ? { accept: "application/json" }
          : { accept: "application/json", "content-type": "application/json" },
    };
    if (body !== undefined) init.body = body;
    if (options?.signal !== undefined) init.signal = options.signal;

    let response: Response;
    let text: string;
    try {
      response = await fetchFn(`${origin}${PREFIX}${path}`, init);
      text = await response.text();
    } catch (error) {
      if (aborted(error, options?.signal)) throw error;
      throw new ClientError("unreachable", null);
    }

    if (!response.ok) {
      const envelope = decode(ErrorBodySchema, text);
      if (envelope.ok) {
        const { code, detail } = envelope.value.error;
        throw new ApiError(code, publicMessage(code), detail);
      }
      const proxy = proxyError(response, text);
      if (proxy !== null) throw proxy;
      throw new ClientError("invalid_response", response.status);
    }
    const decoded = decode(schema, text);
    if (!decoded.ok) throw new ClientError("invalid_response", response.status);
    return decoded.value;
  }

  const id = (value: string) => encodeURIComponent(value);

  return {
    meta: (options) => call(MetaViewSchema, "/meta", options),
    tokens: (options) => call(TokenListSchema, "/tokens", options),
    market: (options) => call(MarketSnapshotSchema, "/market", options),
    balances: (owner, options) =>
      call(WalletBalancesSchema, `/balances?owner=${id(owner)}`, options),
    quote: (request, options) =>
      call(QuoteBookSchema, `/quote?${quoteQuery(request).toString()}`, options),
    build: (request, options) =>
      call(BuildTicketSchema, "/orders", options, body(BuildRequestSchema, request)),
    submit: (orderId, request, options) =>
      call(
        OrderViewSchema,
        `/orders/${id(orderId)}/submit`,
        options,
        body(SubmitRequestSchema, request),
      ),
    submitBundle: (request, options) =>
      call(
        BundleSubmitResponseSchema,
        "/orders/bundle/submit",
        options,
        body(BundleSubmitRequestSchema, request),
      ),
    order: (orderId, options) => call(OrderViewSchema, `/orders/${id(orderId)}`, options),
    createReport: (request, options) =>
      call(
        CreateReportResponseSchema,
        "/reports",
        options,
        body(CreateReportRequestSchema, request),
      ),
    report: (reportId, options) => call(ReportViewSchema, `/reports/${id(reportId)}`, options),
  };
}
