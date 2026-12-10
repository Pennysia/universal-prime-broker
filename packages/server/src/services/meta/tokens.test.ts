import { decode } from "@upb/core/contract/codec";
import { TokenListSchema } from "@upb/core/contract/tokens";
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, runRoute } from "../../http/testing";
import { TOKENS_MAX_AGE_S, tokensRoute } from "./tokens";

function options() {
  const clock = fixedClock();
  return { clock, log: captureLog(), timers: fakeTimers(clock) };
}

describe("GET /api/v1/tokens", () => {
  it("serves the reviewed list, cached an hour, readable with the contract schema", async () => {
    const response = await runRoute(tokensRoute(REVIEWED_TOKENS), "/api/v1/tokens", options());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      `public, max-age=${TOKENS_MAX_AGE_S}, stale-while-revalidate=${TOKENS_MAX_AGE_S}`,
    );
    expect(TOKENS_MAX_AGE_S).toBe(3600);
    const decoded = decode(TokenListSchema, await response.text());
    if (!decoded.ok) throw new Error(decoded.issues.join("; "));
    expect(decoded.value.tokens).toEqual(REVIEWED_TOKENS);
  });

  it("refuses a list the contract would refuse when the route is built, not when it is served", () => {
    const sol = REVIEWED_TOKENS[0] as TokenInfo;
    expect(() => tokensRoute([sol, { ...sol }])).toThrow();
    expect(() => tokensRoute([{ ...sol, mint: "not-a-mint" as Mint }])).toThrow();
  });

  it("answers only GET", async () => {
    const post = new Request("http://api.test/api/v1/tokens", {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json" },
    });
    const response = await runRoute(tokensRoute(REVIEWED_TOKENS), post, options());
    expect(response.status).toBe(405);
    expect(await errorCode(response)).toBe("method_not_allowed");
  });
});
