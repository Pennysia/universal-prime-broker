/** Public route definition for `GET /api/v1/tokens/:key/fundamentals`. */
import { ApiError } from "@upb/core/model/errors";
import { json } from "../../http/respond";
import type { Route } from "../../http/types";
import type { FundamentalsLoader } from "./fundamentals";
import type { TokenFundamentalsResponse } from "./fundamentals-types";

export function createFundamentalsRoute(
  loader: FundamentalsLoader,
): Route<unknown, unknown, TokenFundamentalsResponse | Response> {
  return {
    method: "GET",
    path: "/api/v1/tokens/:key/fundamentals",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 300, swrS: 900 },
    deadlineMs: 12_000,
    async handler(ctx) {
      const rawKey = ctx.params["key"];
      if (rawKey === undefined || rawKey.trim().length === 0 || rawKey.length > 128) {
        throw new ApiError("bad_request", "invalid token key", { reason: "key" });
      }
      const data = await loader.load(rawKey, ctx.signal);
      if (data === null) {
        throw new ApiError("not_found", "token not found", { reason: "token" });
      }
      if (
        data.tokenomics.source === null &&
        data.security.immunefi === null &&
        data.security.rugcheck === null &&
        data.financials === null
      ) {
        return json(data, 200, "no-store");
      }
      return data;
    },
  };
}
