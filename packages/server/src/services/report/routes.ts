/**
 * The report routes (design 2.6). POST /api/v1/reports takes `{wallet}` (any address) and
 * answers `{reportId, estimate}` at once: the job runs in the background. GET
 * /api/v1/reports/:id answers the current view (progress, rows, summary); an unknown or
 * malformed id is 404. Both answers go through the contract encoder, so only what the schema
 * reads is sent. The plan-dependent job limits are the service's (admission.ts); a refusal
 * carries Retry-After.
 */
import { asSchema, encode, parseWire } from "@upb/core/contract/codec";
import type { WireSchema } from "@upb/core/contract/primitives";
import {
  type CreateReportRequest,
  CreateReportRequestSchema,
  CreateReportResponseSchema,
  ReportViewSchema,
} from "@upb/core/contract/report";
import { IdSchema } from "@upb/core/contract/values";
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { ReportApi } from "../../apis";
import { errorOf } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";

export const CREATE_PATH = "/api/v1/reports";
export const VIEW_PATH = "/api/v1/reports/:id";
const MAX_BODY_BYTES = 1024;

/** ReportApi extended with the optional HTTP client identity for per-client hourly admission. */
export interface ReportRouteApi extends ReportApi {
  start(
    wallet: Wallet,
    now: UnixMs,
    client?: string,
  ): Promise<{ reportId: string; estimateCalls: number }>;
}

function encoded<T>(schema: WireSchema<T>, value: T): Response {
  return new Response(encode(schema, value), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export function reportRoutes(api: ReportRouteApi): AnyRoute[] {
  const create: Route<unknown, CreateReportRequest, Response> = {
    method: "POST",
    path: CREATE_PATH,
    access: "public",
    limit: { perClient: { perMinute: 3, burst: 3 } },
    body: { schema: asSchema(CreateReportRequestSchema), maxBytes: MAX_BODY_BYTES },
    cache: "no-store",
    deadlineMs: 2_000,
    async handler(ctx) {
      try {
        const started = await api.start(ctx.body.wallet, ctx.now, ctx.client);
        return encoded(CreateReportResponseSchema, {
          reportId: started.reportId,
          estimate: { calls: started.estimateCalls },
        });
      } catch (thrown) {
        const retry = thrown instanceof ApiError ? thrown.detail?.["retryAfterS"] : undefined;
        if (
          thrown instanceof ApiError &&
          thrown.code === "rate_limited" &&
          typeof retry === "number"
        ) {
          return errorOf(
            "rate_limited",
            { scope: String(thrown.detail?.["scope"] ?? "jobs") },
            { "retry-after": String(retry) },
          );
        }
        throw thrown;
      }
    },
  };

  const view: Route<unknown, unknown, Response> = {
    method: "GET",
    path: VIEW_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    deadlineMs: 1_000,
    async handler(ctx) {
      const id = parseWire(IdSchema, ctx.params["id"]);
      const found = id.ok ? api.get(id.value) : null;
      if (found === null) return errorOf("not_found");
      return encoded(ReportViewSchema, found);
    },
  };

  return [create, view];
}
