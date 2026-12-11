import { mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { FetchFn, Secret } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import type { ProviderContext } from "../types";
import { BITGET_AGGREGATOR_PROGRAM, BITGET_QUOTE_PATH, BITGET_SWAP_PATH } from "./program";
import { createBitgetProvider } from "./provider";
import { BITGET_RULES } from "./rules";
import { type BitgetCredentials, bitgetAuthHeaders } from "./sign";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const UNREVIEWED = mint("11111111111111111111111111111112");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};

const wrap = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

const CREDS: BitgetCredentials = {
  key: wrap("bitget-test-key"),
  secret: wrap("bitget-test-secret"),
};

interface SeenCall {
  readonly url: URL;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string;
}

function mockFetch(responses: Response[]): { fetch: FetchFn; calls: SeenCall[] } {
  const calls: SeenCall[] = [];
  const fetch: FetchFn = async (input, init) => {
    const url = input instanceof URL ? input : new URL(String(input));
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : "",
    });
    const next = responses.shift();
    if (next === undefined) throw new Error("unexpected fetch call");
    return next;
  };
  return { fetch, calls };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("createBitgetProvider", () => {
  it("quotes without a wallet and re-quotes via /swap for the real taker with exact signed rawBody", async () => {
    const quoteFixture = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    const swapFixture = loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json");
    const clock = fixedClock(unixMs(1_765_450_000_000));
    const timers = fakeTimers(clock);
    const log = captureLog();
    const { fetch, calls } = mockFetch([jsonResponse(quoteFixture), jsonResponse(swapFixture)]);

    const provider = createBitgetProvider({
      credentials: CREDS,
      clock,
      timers,
      rules: BITGET_RULES,
    });
    expect(provider.id).toBe("bitget");
    expect(provider.kind).toBe("aggregator");
    expect(provider.needsKey).toBe(true);
    expect(provider.needsWallet).toBe(false);

    const ctx = (): ProviderContext => ({
      fetch,
      clock,
      log,
      signal: new AbortController().signal,
    });

    const quoted = await provider.quote(REQ, ctx());
    expect(quoted.ok).toBe(true);
    if (!quoted.ok) return;
    expect(quoted.quote.out).toBe(18_450_000n);
    expect(quoted.quote.providerMin).toBe(18_357_750n);
    expect(quoted.quote.quotedAt).toBe(unixMs(1_765_450_000_000));

    // Advance past the 1 s pace interval so the build re-quote runs immediately.
    clock.advance(1_000);
    const built = await provider.build(quoted.quote, TAKER, ctx());
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    expect(built.parts.sourceAccount).toBe(accounts?.source);
    expect(built.parts.destinationAccount).toBe(accounts?.destination);
    expect(built.parts.quotedOut).toBe(18_450_000n);
    expect(built.parts.providerMin).toBe(18_357_750n);
    expect(built.parts.swap.programAddress).toBe(BITGET_AGGREGATOR_PROGRAM);
    expect(built.parts.lookupTables).toHaveLength(2);
    expect(built.parts.cuHint).toBe(320_000);

    // Verify both requests: URLs, bodies, zero feeRate, wei unit, and exact HMAC signature over rawBody
    expect(calls).toHaveLength(2);
    const [qCall, sCall] = calls;
    if (!qCall || !sCall) throw new Error("expected 2 calls");

    expect(qCall.method).toBe("POST");
    expect(qCall.url.pathname).toBe(BITGET_QUOTE_PATH);
    expect(JSON.parse(qCall.body)).toEqual({
      fromChain: "sol",
      toChain: "sol",
      fromContract: WSOL,
      toContract: USDC,
      fromAmount: "100000000",
      amountUnit: "wei",
      feeRate: 0,
      solTxVersion: "v0",
      solMaxAccounts: "36",
    });
    const expectedQ = bitgetAuthHeaders(CREDS, {
      apiPath: BITGET_QUOTE_PATH,
      body: qCall.body,
      now: unixMs(1_765_450_000_000),
    });
    expect(qCall.headers.get("x-api-key")).toBe(expectedQ["x-api-key"]);
    expect(qCall.headers.get("x-api-timestamp")).toBe(expectedQ["x-api-timestamp"]);
    expect(qCall.headers.get("x-api-signature")).toBe(expectedQ["x-api-signature"]);

    expect(sCall.method).toBe("POST");
    expect(sCall.url.pathname).toBe(BITGET_SWAP_PATH);
    expect(JSON.parse(sCall.body)).toEqual({
      fromChain: "sol",
      toChain: "sol",
      fromContract: WSOL,
      toContract: USDC,
      fromAmount: "100000000",
      amountUnit: "wei",
      feeRate: 0,
      solTxVersion: "v0",
      solMaxAccounts: "36",
      fromAddress: TAKER,
      toAddress: TAKER,
      market: "bgwaggregator",
      slippage: 0.5,
      requestMod: "simple",
    });
    const expectedS = bitgetAuthHeaders(CREDS, {
      apiPath: BITGET_SWAP_PATH,
      body: sCall.body,
      now: unixMs(1_765_450_001_000),
    });
    expect(sCall.headers.get("x-api-signature")).toBe(expectedS["x-api-signature"]);

    // Never log secrets or signed headers
    const serialized = JSON.stringify(log.entries);
    expect(serialized).not.toContain("bitget-test-key");
    expect(serialized).not.toContain("bitget-test-secret");
    expect(serialized).not.toContain(expectedQ["x-api-signature"] ?? "");
    expect(serialized).not.toContain(expectedS["x-api-signature"] ?? "");
  });

  it("paces back-to-back calls to BITGET_PACE and honors 429 Retry-After", async () => {
    const quoteFixture = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    const clock = fixedClock(unixMs(1_765_450_000_000));
    const log = captureLog();
    const { fetch, calls } = mockFetch([
      jsonResponse(quoteFixture),
      new Response("", { status: 429, headers: { "retry-after": "5" } }),
      jsonResponse(quoteFixture),
    ]);

    const provider = createBitgetProvider({
      credentials: CREDS,
      clock,
      timers: null,
      rules: BITGET_RULES,
    });
    const ctx = (): ProviderContext => ({
      fetch,
      clock,
      log,
      signal: new AbortController().signal,
    });

    expect((await provider.quote(REQ, ctx())).ok).toBe(true);
    // Immediate second call with timers=null is paced without hitting fetch
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "paced" });
    expect(calls).toHaveLength(1);

    // After 1 s, second call hits HTTP 429 with Retry-After: 5
    clock.advance(1_000);
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(2);

    // Within 5 s back-off, third call is short-circuited as rate_limited
    clock.advance(4_000);
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(2);

    // After back-off expires, call succeeds
    clock.advance(1_000);
    expect((await provider.quote(REQ, ctx())).ok).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it("maps envelope errors and HTTP 403 auth failures cleanly", async () => {
    const clock = fixedClock(unixMs(1_765_450_000_000));
    const log = captureLog();
    const { fetch } = mockFetch([
      jsonResponse({ status: 1, error_code: 80012, data: null, msg: "no quote" }),
      jsonResponse({ status: 1, error_code: 80007, data: null, msg: "bad partner" }),
      new Response("forbidden", { status: 403 }),
    ]);

    const provider = createBitgetProvider({
      credentials: CREDS,
      clock,
      timers: null,
      rules: BITGET_RULES,
    });
    const ctx = (): ProviderContext => ({
      fetch,
      clock,
      log,
      signal: new AbortController().signal,
    });

    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "no_route" });
    clock.advance(1_000);
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "unavailable" });
    clock.advance(1_000);
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "unavailable" });
  });

  it("refuses foreign payloads and unreviewed mints on build", async () => {
    const clock = fixedClock(unixMs(1_765_450_000_000));
    const log = captureLog();
    const { fetch, calls } = mockFetch([]);
    const provider = createBitgetProvider({
      credentials: CREDS,
      clock,
      timers: null,
      rules: BITGET_RULES,
    });
    const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };

    const foreignQuote = {
      provider: "bitget" as const,
      out: raw(100n),
      providerMin: raw(99n),
      route: [],
      fees: [],
      providerImpactPct: null,
      quotedAt: unixMs(1_765_450_000_000),
      expiresAt: null,
      routeHash: "abc",
      payload: { provider: "jupiter", request: REQ },
    };
    expect(await provider.build(foreignQuote, TAKER, ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const unreviewedQuote = {
      ...foreignQuote,
      payload: {
        provider: "bitget",
        request: { ...REQ, sell: UNREVIEWED },
        market: "bgwaggregator",
      },
    };
    expect(await provider.build(unreviewedQuote, TAKER, ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });

    // Slippage above MAX_SLIPPAGE_BPS (1000) fails closed before pacing or calling fetch (never throws RangeError)
    expect(await provider.quote({ ...REQ, slippageBps: 1_500 }, ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
    expect(
      await provider.build(
        {
          ...foreignQuote,
          payload: {
            provider: "bitget",
            request: { ...REQ, slippageBps: 1_500 },
            market: "bgwaggregator",
          },
        },
        TAKER,
        ctx,
      ),
    ).toEqual({
      ok: false,
      status: "invalid_response",
    });
    expect(calls).toHaveLength(0);
  });
});
