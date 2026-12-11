import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { FetchFn, Secret } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import type { ProviderContext } from "../types";
import {
  BINANCE_INNER_PROGRAMS,
  BINANCE_PACE,
  BINANCE_QUOTE_PATH,
  BINANCE_QUOTE_TTL_MS,
  BINANCE_ROUTER_PROGRAM,
  BINANCE_SWAP_DATA,
  BINANCE_SWAP_INSTRUCTION_PATH,
  SWAP_WITH_POSITIVE_SLIPPAGE_V4,
} from "./program";
import { createBinanceProvider } from "./provider";
import { BINANCE_RULES } from "./rules";
import { binanceSign } from "./sign";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const UNREVIEWED = mint("11111111111111111111111111111111");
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

const KEY_TEXT = "binance-test-api-key-only";
const SECRET_TEXT = "binance-test-secret-only";
const CREDS = { key: wrap(KEY_TEXT), secret: wrap(SECRET_TEXT) };

interface SeenCall {
  url: URL;
  headers: Headers;
}

function scriptedFetch(responses: readonly (Response | (() => Response))[]): {
  fetch: FetchFn;
  calls: SeenCall[];
} {
  const calls: SeenCall[] = [];
  let i = 0;
  const fetchFn: FetchFn = async (input, init) => {
    const url =
      input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
    calls.push({ url, headers: new Headers(init?.headers) });
    const next = responses[i++];
    if (next === undefined) throw new Error(`unexpected fetch #${i}: ${url.pathname}`);
    return typeof next === "function" ? next() : next;
  };
  return { fetch: fetchFn, calls };
}

const jsonResponse = (body: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

async function drain<T>(
  promise: Promise<T>,
  timers: ReturnType<typeof fakeTimers>,
  stepMs: number,
): Promise<T> {
  let done = false;
  void promise.finally(() => {
    done = true;
  });
  while (!done) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (!done && timers.pending() > 0) timers.tick(stepMs);
  }
  return promise;
}

describe("Binance provider (quote and build)", () => {
  it("quotes, re-quotes for the real taker at build, signs with /build prefix, and never logs secrets", async () => {
    const startMs = Date.parse("2026-12-11T12:00:00.000Z");
    const clock = fixedClock(startMs);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const quoteFixture = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    const freshQuoteFixture = structuredClone(quoteFixture) as {
      data: { quoteId: string }[];
    };
    if (freshQuoteFixture.data[2]) freshQuoteFixture.data[2].quoteId = "q-fresh-requote-9999";
    const swapFixture = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json");

    const { fetch, calls } = scriptedFetch([
      () => jsonResponse(quoteFixture),
      () => jsonResponse(freshQuoteFixture),
      () => jsonResponse(swapFixture),
    ]);

    const provider = createBinanceProvider({
      credentials: CREDS,
      clock,
      timers,
      rules: BINANCE_RULES,
    });
    expect(provider.id).toBe("binance");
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
    expect(quoted.quote.out).toBe(15_234_567n);
    expect(quoted.quote.providerMin).toBe(15_158_394n);
    expect(quoted.quote.expiresAt).toBe(startMs + BINANCE_QUOTE_TTL_MS);

    // Advance past the 200 ms pace interval before build.
    clock.advance(BINANCE_PACE.intervalMs);
    const built = await drain(
      provider.build(quoted.quote, TAKER, ctx()),
      timers,
      BINANCE_PACE.intervalMs,
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    expect(built.parts.sourceAccount).toBe(accounts?.source);
    expect(built.parts.destinationAccount).toBe(accounts?.destination);
    expect(built.parts.quotedOut).toBe(15_234_567n);
    expect(built.parts.providerMin).toBe(15_158_394n);
    expect(built.parts.swap.programAddress).toBe(BINANCE_ROUTER_PROGRAM);
    expect(built.parts.swap.data[0]).toBe(SWAP_WITH_POSITIVE_SLIPPAGE_V4[0]);
    expect(built.parts.lookupTables).toEqual(["4sKLJ1Qoudh8PJyqBeuKocYdsZvxTcRShUt9aKqwhgvC"]);

    // Verify all 3 signed HTTP calls: quote, fresh re-quote, swap-instruction using the fresh quoteId.
    expect(calls).toHaveLength(3);
    expect(calls[0]?.url.pathname).toBe(BINANCE_QUOTE_PATH);
    expect(calls[1]?.url.pathname).toBe(BINANCE_QUOTE_PATH);
    expect(calls[2]?.url.pathname).toBe(BINANCE_SWAP_INSTRUCTION_PATH);
    expect(calls[2]?.url.searchParams.get("userWalletAddress")).toBe(TAKER);
    expect(calls[2]?.url.searchParams.get("slippagePercent")).toBe("0.5");
    expect(calls[2]?.url.searchParams.get("quoteId")).toBe("q-fresh-requote-9999");

    for (const call of calls) {
      const ts = call.headers.get("x-oc-timestamp") ?? "";
      const pathWithQuery = `${call.url.pathname}${call.url.search}`;
      expect(call.headers.get("x-oc-apikey")).toBe(KEY_TEXT);
      expect(call.headers.get("x-oc-nonce")).toMatch(/^[0-9a-f-]{36}$/);
      expect(call.headers.get("x-oc-sign")).toBe(
        binanceSign(CREDS.secret, ts, "GET", pathWithQuery),
      );
    }

    // Never log key, secret, or signature.
    const serializedLogs = JSON.stringify(log.entries);
    expect(serializedLogs).not.toContain(KEY_TEXT);
    expect(serializedLogs).not.toContain(SECRET_TEXT);
    for (const call of calls) {
      expect(serializedLogs).not.toContain(call.headers.get("x-oc-sign") ?? "missing");
    }
  });

  it("refuses vendor switch or output downgrade between build re-quote and swap-instruction", async () => {
    const clock = fixedClock(Date.parse("2026-12-11T12:00:00.000Z"));
    const timers = fakeTimers(clock);
    const log = captureLog();
    const quoteFixture = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    const swapFixture = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json") as {
      data: {
        routerResult: Record<string, unknown>;
        instructionLists: { accounts: { pubkey: string }[]; data: string }[];
      };
    };

    const switchedVendor = structuredClone(swapFixture);
    switchedVendor.data.routerResult["vendorName"] = "LiquidMesh";
    const swapAccounts = switchedVendor.data.instructionLists[4]?.accounts[0];
    if (swapAccounts && BINANCE_INNER_PROGRAMS["LiquidMesh"]) {
      swapAccounts.pubkey = BINANCE_INNER_PROGRAMS["LiquidMesh"];
    }

    const downgradedOut = structuredClone(swapFixture);
    downgradedOut.data.routerResult["toTokenAmount"] = "15234566";
    const swapIx = downgradedOut.data.instructionLists[4];
    if (swapIx) {
      const bytes = new Uint8Array(Buffer.from(swapIx.data, "base64"));
      new DataView(bytes.buffer).setBigUint64(BINANCE_SWAP_DATA.expectOut, 15_234_566n, true);
      swapIx.data = Buffer.from(bytes).toString("base64");
    }

    const { fetch } = scriptedFetch([
      () => jsonResponse(quoteFixture),
      () => jsonResponse(quoteFixture),
      () => jsonResponse(switchedVendor),
      () => jsonResponse(quoteFixture),
      () => jsonResponse(downgradedOut),
    ]);
    const provider = createBinanceProvider({
      credentials: CREDS,
      clock,
      timers,
      rules: BINANCE_RULES,
    });
    const ctx = (): ProviderContext => ({
      fetch,
      clock,
      log,
      signal: new AbortController().signal,
    });

    const quoted = await provider.quote(REQ, ctx());
    if (!quoted.ok) throw new Error("expected quote");

    const vendorBuild = await drain(
      provider.build(quoted.quote, TAKER, ctx()),
      timers,
      BINANCE_PACE.intervalMs,
    );
    expect(vendorBuild).toEqual({ ok: false, status: "invalid_response" });
    expect(log.entries.at(-1)).toMatchObject({
      event: "order.refused",
      fields: { provider: "binance", reason: "vendor_changed" },
    });

    const downgradeBuild = await drain(
      provider.build(quoted.quote, TAKER, ctx()),
      timers,
      BINANCE_PACE.intervalMs,
    );
    expect(downgradeBuild).toEqual({ ok: false, status: "invalid_response" });
    expect(log.entries.at(-1)).toMatchObject({
      event: "order.refused",
      fields: { provider: "binance", reason: "out_downgraded" },
    });
  });

  it("enforces BINANCE_PACE (5 req/s) and feeds HTTP 429 and HTTP 200 code-42900 Retry-After into the pace gate", async () => {
    const clock = fixedClock(Date.parse("2026-12-11T12:00:00.000Z"));
    const log = captureLog();
    const quoteFixture = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    const { fetch, calls } = scriptedFetch([
      () => jsonResponse(quoteFixture),
      () => jsonResponse({ code: 42900, msg: "rate limit" }, 429, { "retry-after": "5" }),
      () => jsonResponse(quoteFixture),
      () => jsonResponse({ code: 42900, msg: "rate limit" }, 200, { "retry-after": "4" }),
      () => jsonResponse(quoteFixture),
    ]);
    const provider = createBinanceProvider({
      credentials: CREDS,
      clock,
      timers: null,
      rules: BINANCE_RULES,
    });
    const ctx = (): ProviderContext => ({
      fetch,
      clock,
      log,
      signal: new AbortController().signal,
    });

    expect((await provider.quote(REQ, ctx())).ok).toBe(true);
    // Within 200 ms without timers -> paced (no fetch).
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "paced" });
    expect(calls).toHaveLength(1);

    // At +200 ms -> HTTP 429 with Retry-After: 5 s.
    clock.advance(BINANCE_PACE.intervalMs);
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(2);

    // Within 5 s -> rate_limited directly from pace gate (no fetch).
    clock.advance(4_999);
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(2);

    // At +5 s -> recovers.
    clock.advance(1);
    expect((await provider.quote(REQ, ctx())).ok).toBe(true);
    expect(calls).toHaveLength(3);

    // HTTP 200 envelope code 42900 with Retry-After: 4 s also feeds the pace gate.
    clock.advance(BINANCE_PACE.intervalMs);
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(4);

    clock.advance(3_999);
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(4);

    clock.advance(1);
    expect((await provider.quote(REQ, ctx())).ok).toBe(true);
    expect(calls).toHaveLength(5);
  });

  it("maps no-route, auth failure, invalid slippage, unreviewed mints, and >2^53 JSON integers", async () => {
    const clock = fixedClock(Date.parse("2026-12-11T12:00:00.000Z"));
    const log = captureLog();
    const largeSwap = loadFixture(FIXTURES, "swap-instruction-large-amount.constructed.json");
    const rawLargeQuote = JSON.stringify({
      code: 0,
      data: [
        {
          binanceChainId: "CT_501",
          executionMode: "SWAP",
          quoteId: "q-large-int-0001",
          vendorName: "Jupiter",
          fromToken: { tokenContractAddress: WSOL, isHoneyPot: false, taxRate: "0" },
          toToken: { tokenContractAddress: USDC, isHoneyPot: false, taxRate: "0" },
          fromTokenAmount: "9007199254740995",
          toTokenAmount: "9007199254741111",
          feeAmount: null,
        },
      ],
    })
      .replace('"9007199254740995"', "9007199254740995")
      .replace('"9007199254741111"', "9007199254741111");
    // Replace quoted string amounts with exact unquoted integers > 2^53.
    const rawLargeSwap = JSON.stringify(largeSwap)
      .replace('"9007199254740995"', "9007199254740995")
      .replace('"9007199254741111"', "9007199254741111");

    const { fetch, calls } = scriptedFetch([
      () => jsonResponse({ code: 40421, msg: "Insufficient liquidity" }, 200),
      () => jsonResponse({ code: 40101, msg: "API Key is required" }, 401),
      () => jsonResponse(rawLargeQuote, 200),
      () => jsonResponse(rawLargeQuote, 200),
      () => jsonResponse(rawLargeSwap, 200),
    ]);
    const timers = fakeTimers(clock);
    const provider = createBinanceProvider({
      credentials: CREDS,
      clock,
      timers,
      rules: BINANCE_RULES,
    });
    const ctx = (): ProviderContext => ({
      fetch,
      clock,
      log,
      signal: new AbortController().signal,
    });

    // Invalid slippage (> MAX_SLIPPAGE_BPS, e.g. 1500 or 9995) fails fast without fetching.
    for (const slippageBps of [1_001, 1_500, 9_995]) {
      expect(await provider.quote({ ...REQ, slippageBps }, ctx())).toEqual({
        ok: false,
        status: "invalid_response",
      });
    }
    expect(calls).toHaveLength(0);

    // 40421 -> no_route.
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "no_route" });

    // 40101 -> unavailable.
    clock.advance(BINANCE_PACE.intervalMs);
    expect(await provider.quote(REQ, ctx())).toEqual({ ok: false, status: "unavailable" });

    // >2^53 JSON integer amounts preserved end-to-end through providerCall's exact parser.
    clock.advance(BINANCE_PACE.intervalMs);
    const largeReq: QuoteRequest = {
      sell: WSOL,
      buy: USDC,
      amount: raw(9_007_199_254_740_995n),
      slippageBps: 50,
      taker: null,
    };
    const quoted = await provider.quote(largeReq, ctx());
    expect(quoted.ok).toBe(true);
    if (!quoted.ok) return;
    expect(quoted.quote.out).toBe(9_007_199_254_741_111n);

    // Slippage > MAX_SLIPPAGE_BPS at build fails closed without fetching.
    const callsBeforeBuildSlippage = calls.length;
    const highSlippagePayload = {
      ...quoted.quote,
      payload: { provider: "binance", request: { ...largeReq, slippageBps: 1_500 } },
    };
    expect(await provider.build(highSlippagePayload, TAKER, ctx())).toEqual({
      ok: false,
      status: "invalid_response",
    });
    expect(calls).toHaveLength(callsBeforeBuildSlippage);

    // Unreviewed mint at build fails closed as unavailable without fetching.
    const unreviewedPayload = {
      ...quoted.quote,
      payload: { provider: "binance", request: { ...largeReq, sell: UNREVIEWED } },
    };
    expect(await provider.build(unreviewedPayload, TAKER, ctx())).toEqual({
      ok: false,
      status: "unavailable",
    });

    // Build with >2^53 integers succeeds end-to-end.
    clock.advance(BINANCE_PACE.intervalMs);
    const built = await drain(
      provider.build(quoted.quote, TAKER, ctx()),
      timers,
      BINANCE_PACE.intervalMs,
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.parts.quotedOut).toBe(9_007_199_254_741_111n);
  });
});
