/**
 * GET /api/v1/tokens: the reviewed token list, as committed (decimals and token program read
 * from chain when it was generated). It changes only with a deploy, so it is encoded once and
 * cached an hour by clients and proxies.
 */
import { TokenListSchema } from "@upb/core/contract/tokens";
import type { TokenInfo } from "@upb/core/model/amount";
import type { Route } from "../../http/types";
import { wire } from "./wire";

export const TOKENS_MAX_AGE_S = 3600;

export function tokensRoute(tokens: readonly TokenInfo[]): Route<unknown, unknown, unknown> {
  const body = wire(TokenListSchema, { tokens: [...tokens] });
  return {
    method: "GET",
    path: "/api/v1/tokens",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: TOKENS_MAX_AGE_S, swrS: TOKENS_MAX_AGE_S },
    deadlineMs: 1000,
    handler: async () => body,
  };
}
