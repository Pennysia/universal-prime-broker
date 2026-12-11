import { address } from "@solana/kit";
import { mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { FetchFn, Secret } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import type { ProviderContext } from "../types";
import { OKX_BASE_URL, OKX_ROUTER_PROGRAM } from "./program";
import { createOkxProvider, okxQuoteUrl, okxSwapInstructionUrl } from "./provider";
import { OKX_RULES } from "./rules";
import { type OkxCredentials, okxSign, okxTimestamp } from "./sign";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const START = unixMs(Date.parse("2026-12-11T10:00:00.000Z"));

const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

const CREDS: OkxCredentials = {
  key: secret("okx-test-key-value"),
  secret: secret("okx-test-secret-value"),
  passphrase: secret("okx-test-passphrase-value"),
  project: "okx-test-project",
};

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};

const QUOTE_URL = okxQuoteUrl(OKX_BASE_URL, REQ);
const BUILD_URL = okxSwapInstructionUrl(OKX_BASE_URL, REQ, address(TAKER), "0.5");

function makeCtx(
  fetch: FetchFn,
  clock: ReturnType<typeof fixedClock>,
  log = captureLog(),
): ProviderContext {
  return { fetch, clock, log, signal: new AbortController().signal };
}

describe("createOkxProvider", () => {
  it("quotes via /quote and re-quotes via /swap-instruction for the real taker with valid HMAC headers", async () => {
    const clock = fixedClock(START);
    const quoteJson = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    const buildJson = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json");

    const http = fixtureFetch({
      [`GET ${QUOTE_URL.href}`]: { json: quoteJson },
      [`GET ${BUILD_URL.href}`]: { json: buildJson },
    });

    const log = captureLog();
    const provider = createOkxProvider({
      credentials: CREDS,
      clock,
      timers: null,
      rules: OKX_RULES,
    });
    expect(provider.id).toBe("okx");
    expect(provider.kind).toBe("aggregator");
    expect(provider.needsKey).toBe(true);
    expect(provider.needsWallet).toBe(false);

    const quoted = await provider.quote(REQ, makeCtx(http.fetch, clock, log));
    expect(quoted.ok).toBe(true);
    if (!quoted.ok) return;
    expect(quoted.quote.out).toBe(14_250_000n);
    expect(quoted.quote.providerMin).toBe(14_178_750n);
    expect(quoted.quote.quotedAt).toBe(START);

    const qReq = http.calls[0]?.request;
    if (qReq === undefined) throw new Error("missing quote request");
    expect(QUOTE_URL.pathname).toBe("/api/v6/dex/aggregator/quote");
    expect(QUOTE_URL.searchParams.get("chainIndex")).toBe("501");
    expect(QUOTE_URL.searchParams.get("swapMode")).toBe("exactIn");
    expect(QUOTE_URL.searchParams.has("feePercent")).toBe(false);
    expect(QUOTE_URL.searchParams.has("autoSlippage")).toBe(false);
    expect(qReq.headers.get("ok-access-key")).toBe("okx-test-key-value");
    expect(qReq.headers.get("ok-access-passphrase")).toBe("okx-test-passphrase-value");
    expect(qReq.headers.get("ok-access-project")).toBe("okx-test-project");
    expect(qReq.headers.get("ok-access-sign")).toBe(
      okxSign(CREDS.secret, okxTimestamp(START), "GET", `${QUOTE_URL.pathname}${QUOTE_URL.search}`),
    );

    // Advance clock past the 1 s pace interval and re-quote for the real taker.
    clock.advance(1_000);
    const buildTime = clock.now();
    const built = await provider.build(quoted.quote, TAKER, makeCtx(http.fetch, clock, log));
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    expect(built.parts.swap.programAddress).toBe(OKX_ROUTER_PROGRAM);
    expect(built.parts.sourceAccount).toBe(accounts?.source);
    expect(built.parts.destinationAccount).toBe(accounts?.destination);
    expect(built.parts.quotedOut).toBe(14_250_000n);
    expect(built.parts.providerMin).toBe(14_178_750n);
    expect(built.parts.lookupTables).toEqual([
      address("Ga7MuV4c198RzhFvvpEHFVLUHaEDAM1VqW2rr2sJqfxe"),
      address("2WejwkssZt7cd2At71Cc4yiev5cAKc5iZt3cZdyL5tkQ"),
    ]);

    const bReq = http.calls[1]?.request;
    if (bReq === undefined) throw new Error("missing build request");
    expect(BUILD_URL.pathname).toBe("/api/v6/dex/aggregator/swap-instruction");
    expect(BUILD_URL.searchParams.get("userWalletAddress")).toBe(TAKER);
    expect(BUILD_URL.searchParams.get("slippagePercent")).toBe("0.5");
    expect(BUILD_URL.searchParams.get("maxAccounts")).toBe("36");
    expect(bReq.headers.get("ok-access-sign")).toBe(
      okxSign(
        CREDS.secret,
        okxTimestamp(buildTime),
        "GET",
        `${BUILD_URL.pathname}${BUILD_URL.search}`,
      ),
    );

    // Never log any credential or signature.
    const serialized = JSON.stringify(log.entries);
    expect(serialized).not.toContain("okx-test-key-value");
    expect(serialized).not.toContain("okx-test-secret-value");
    expect(serialized).not.toContain("okx-test-passphrase-value");
    expect(serialized).not.toContain(qReq.headers.get("ok-access-sign") ?? "X");
    expect(serialized).not.toContain(bReq.headers.get("ok-access-sign") ?? "X");
  });

  it("paces calls to 1 req/s and signs with the post-wait timestamp", async () => {
    const clock = fixedClock(START);
    const timers = fakeTimers(clock);
    const quoteJson = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    const timestamps: string[] = [];

    const http = fixtureFetch({
      [`GET ${QUOTE_URL.href}`]: (req) => {
        timestamps.push(req.headers.get("ok-access-timestamp") ?? "");
        return { json: quoteJson };
      },
    });

    const provider = createOkxProvider({
      credentials: CREDS,
      clock,
      timers,
      rules: OKX_RULES,
    });

    const first = await provider.quote(REQ, makeCtx(http.fetch, clock));
    expect(first.ok).toBe(true);

    // Second call waits 1,000 ms (fits QUOTE_MAX_WAIT_MS = 1,000 ms).
    const secondPromise = provider.quote(REQ, makeCtx(http.fetch, clock));
    // Third call would wait 2,000 ms > QUOTE_MAX_WAIT_MS -> paced immediately.
    const third = await provider.quote(REQ, makeCtx(http.fetch, clock));
    expect(third).toEqual({ ok: false, status: "paced" });

    timers.tick(1_000);
    const second = await secondPromise;
    expect(second.ok).toBe(true);
    expect(timestamps).toEqual(["2026-12-11T10:00:00.000Z", "2026-12-11T10:00:01.000Z"]);
  });

  it("maps 82000 no_route, 401 auth failure, and backs off on 429 and HTTP 200 code 50011", async () => {
    const clock = fixedClock(START);
    const log = captureLog();
    let calls = 0;
    const responses = [
      () => ({ json: { code: "82000", msg: "Insufficient liquidity", data: [] } }),
      () => ({
        status: 401,
        json: { code: "50103", msg: "Request header OK-ACCESS-KEY can not be empty." },
      }),
      () => ({
        status: 429,
        headers: { "retry-after": "4" },
        json: { code: "50011", msg: "Too many requests" },
      }),
      () => ({
        status: 200,
        headers: { "retry-after": "3" },
        json: { code: "50011", msg: "Too many requests" },
      }),
    ];

    const http = fixtureFetch({
      [`GET ${QUOTE_URL.href}`]: () => {
        const next = responses[calls++];
        return next ? next() : { status: 500, body: "unexpected" };
      },
    });

    const provider = createOkxProvider({
      credentials: CREDS,
      clock,
      timers: null,
      rules: OKX_RULES,
    });

    expect(await provider.quote(REQ, makeCtx(http.fetch, clock, log))).toEqual({
      ok: false,
      status: "no_route",
    });

    clock.advance(1_000);
    expect(await provider.quote(REQ, makeCtx(http.fetch, clock, log))).toEqual({
      ok: false,
      status: "unavailable",
    });

    clock.advance(1_000);
    expect(await provider.quote(REQ, makeCtx(http.fetch, clock, log))).toEqual({
      ok: false,
      status: "rate_limited",
    });
    // Still inside 4 s Retry-After back-off: does not call fetch.
    clock.advance(3_000);
    expect(await provider.quote(REQ, makeCtx(http.fetch, clock, log))).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(calls).toBe(3);

    // After 4 s back-off clears, HTTP 200 code 50011 also trips a 3 s back-off.
    clock.advance(1_000);
    expect(await provider.quote(REQ, makeCtx(http.fetch, clock, log))).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(calls).toBe(4);
    clock.advance(2_000);
    expect(await provider.quote(REQ, makeCtx(http.fetch, clock, log))).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(calls).toBe(4);

    const serialized = JSON.stringify(log.entries);
    expect(serialized).not.toContain("okx-test-key-value");
    expect(serialized).not.toContain("okx-test-secret-value");
    expect(serialized).not.toContain("okx-test-passphrase-value");
  });
});
