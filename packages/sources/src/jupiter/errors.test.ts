import { mint, raw, wallet } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { type HttpAnswer, providerCall } from "../http-source";
import { jupiterBackOffMs, jupiterFailure, MAX_JUPITER_BACKOFF_MS } from "./errors";
import { parseJupiterBuild } from "./parse";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const URL_BUILD = "https://api.jup.ag/swap/v2/build?x=1";

async function answer(name: string, clockAt = Date.UTC(2026, 11, 11, 0, 0, 0)) {
  const fixture = loadFixture(FIXTURES, name) as FixtureResponse;
  const clock = fixedClock(clockAt);
  const { fetch } = fixtureFetch({ [`GET ${URL_BUILD}`]: fixture });
  const result = await providerCall(
    { provider: "jupiter", endpoint: "GET /swap/v2/build", url: new URL(URL_BUILD), method: "GET" },
    { fetch, clock, log: captureLog(), signal: new AbortController().signal, timers: null },
  );
  return { result, clock };
}

function failed(result: HttpAnswer) {
  if (result.ok) throw new Error("expected a failure");
  return result;
}

describe("jupiterFailure", () => {
  it.each([
    ["error-no-routes.docs.json", "no_route"],
    ["error-failed-quotes.constructed.json", "no_route"],
    ["error-rate-limited.constructed.json", "rate_limited"],
  ] as const)("maps %s to %s", async (name, status) => {
    const { result } = await answer(name);
    expect(jupiterFailure(failed(result))).toBe(status);
  });

  it("leaves a malformed 200 to the parser as invalid_response", async () => {
    const { result } = await answer("build-malformed.constructed.json");
    if (!result.ok) throw new Error("expected a 200");
    const taker = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
    const sell = mint("So11111111111111111111111111111111111111112");
    const buy = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    const accounts = await takerAccounts(taker, sell, buy);
    if (accounts === null) throw new Error("reviewed mints");
    const request = { sell, buy, amount: raw(100_000_000n), slippageBps: 50, taker };
    expect(parseJupiterBuild(result.json, request, accounts)).toMatchObject({
      ok: false,
      status: "invalid_response",
    });
  });

  it("keeps the default mapping for server errors", () => {
    const base = { ok: false as const, startedAt: 0 as never, body: null, retryAfterMs: null };
    expect(jupiterFailure({ ...base, status: "unavailable", httpStatus: 503, headers: null })).toBe(
      "unavailable",
    );
  });
});

describe("jupiterBackOffMs", () => {
  it("backs off until x-ratelimit-reset, capped", async () => {
    const reset = 1_796_928_353_000;
    const { result } = await answer("error-rate-limited.constructed.json", reset - 4_000);
    expect(jupiterBackOffMs(failed(result), reset - 4_000)).toBe(4_000);
    expect(jupiterBackOffMs(failed(result), reset - 600_000)).toBe(MAX_JUPITER_BACKOFF_MS);
    expect(jupiterBackOffMs(failed(result), reset + 1)).toBeNull();
  });

  it("is null for anything but a 429", async () => {
    const { result, clock } = await answer("error-no-routes.docs.json");
    expect(jupiterBackOffMs(failed(result), clock.now())).toBeNull();
  });
});
