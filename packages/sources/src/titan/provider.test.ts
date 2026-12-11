import { readFileSync } from "node:fs";
import { address } from "@solana/kit";
import { mint, raw, type Wallet, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { MAX_PROVIDER_BODY_BYTES, PROVIDER_TIMEOUT_MS } from "../http-source";
import { standInsFor } from "../standins/standins";
import type { ProviderContext } from "../types";
import { TITAN_BASE_URL, TITAN_PROGRAM } from "./program";
import { createTitanProvider, titanSwapUrl } from "./provider";
import { TITAN_RULES } from "./rules";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const FIXTURE_TEXT = readFileSync(
  new URL("./fixtures/quote-sol-usdc.docs.json", import.meta.url),
  "utf8",
);
const FIXTURE_TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const REAL_TAKER = wallet("8AdYBZcRixYVacvhGG2PBNruyoWfmagR6aiBUq6qE1nf");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

const solToUsdc: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(1_000_000_000n),
  slippageBps: 50,
  taker: null,
};

async function fixtureFor(taker: Wallet, sell = SOL, buy = USDC): Promise<string> {
  const from = await takerAccounts(FIXTURE_TAKER, SOL, USDC);
  const to = await takerAccounts(taker, sell, buy);
  if (from === null || to === null) throw new Error("reviewed mints");
  let text = FIXTURE_TEXT;
  if (sell === USDC && buy === SOL) {
    text = text
      .replaceAll(SOL, "__TMP_MINT__")
      .replaceAll(USDC, SOL)
      .replaceAll("__TMP_MINT__", USDC);
  }
  text = text
    .replaceAll(from.taker, to.taker)
    .replaceAll(from.source, to.source)
    .replaceAll(from.destination, to.destination);
  return text;
}

function setup(
  routes: Parameters<typeof fixtureFetch>[0],
  key = "test-titan-key",
  signal = new AbortController().signal,
) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const provider = createTitanProvider({
    key: { reveal: () => key, toString: () => "***", toJSON: () => "***" },
    clock,
    timers,
    rules: TITAN_RULES,
  });
  const ctx: ProviderContext = { fetch, clock, log, signal };
  return { provider, ctx, calls, clock, timers, log };
}

describe("createTitanProvider", () => {
  it("quotes with stand-in (simulate=false) and re-quotes on build for the real taker", async () => {
    const standIn = standInsFor(SOL)[0] as Wallet | undefined;
    if (standIn === undefined) throw new Error("no SOL stand-in");
    const quoteUrl = titanSwapUrl(TITAN_BASE_URL, solToUsdc, address(standIn), "quote").toString();
    const buildUrl = titanSwapUrl(
      TITAN_BASE_URL,
      solToUsdc,
      address(REAL_TAKER),
      "build",
    ).toString();

    const { provider, ctx, calls, clock } = setup({
      [`GET ${quoteUrl}`]: {
        body: await fixtureFor(standIn),
        headers: { "content-type": "application/json" },
      },
      [`GET ${buildUrl}`]: {
        body: await fixtureFor(REAL_TAKER),
        headers: { "content-type": "application/json" },
      },
    });

    const quoted = await provider.quote(solToUsdc, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "titan",
      out: 100_781_959n,
      providerMin: 100_278_049n,
      fees: [],
      providerImpactPct: null,
      quotedAt: clock.now(),
      expiresAt: null,
    });
    expect(calls[0]?.request.headers.get("x-api-key")).toBe("test-titan-key");
    expect(calls[0]?.request.headers.get("accept")).toBe("application/json");
    const qParams = new URL(quoteUrl).searchParams;
    expect(qParams.get("providers")).toBe("Titan");
    expect(qParams.get("titanSwapVersion")).toBe("3");
    expect(qParams.get("transactionFormat")).toBe("0");
    expect(qParams.get("simulate")).toBe("false");
    expect(qParams.get("outputWsol")).toBeNull();

    clock.advance(1_000);
    const built = await provider.build(quoted.quote, REAL_TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    const realAccounts = await takerAccounts(REAL_TAKER, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 100_781_959n,
      providerMin: 100_278_049n,
      cuHint: 171_486,
      sourceAccount: realAccounts?.source,
      destinationAccount: realAccounts?.destination,
    });
    expect(built.parts.swap.programAddress).toBe(TITAN_PROGRAM);
    expect(new URL(buildUrl).searchParams.get("simulate")).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("sends outputWsol=true when buying SOL", async () => {
    const buySol: QuoteRequest = {
      sell: USDC,
      buy: SOL,
      amount: raw(1_000_000_000n),
      slippageBps: 50,
      taker: REAL_TAKER,
    };
    const url = titanSwapUrl(TITAN_BASE_URL, buySol, address(REAL_TAKER), "quote").toString();
    expect(new URL(url).searchParams.get("outputWsol")).toBe("true");
    const { provider, ctx } = setup({
      [`GET ${url}`]: {
        body: await fixtureFor(REAL_TAKER, USDC, SOL),
        headers: { "content-type": "application/json" },
      },
    });
    const quoted = await provider.quote(buySol, ctx);
    expect(quoted.ok).toBe(true);
  });

  it("preserves u64 amounts above 2^53 end to end without losing precision", async () => {
    const bigIn = 9_007_199_254_740_993n;
    const bigOut = 18_446_744_073_709_551_615n;
    const req: QuoteRequest = { ...solToUsdc, amount: raw(bigIn), taker: REAL_TAKER };
    const url = titanSwapUrl(TITAN_BASE_URL, req, address(REAL_TAKER), "quote").toString();
    const buf = Buffer.alloc(23);
    buf.writeUInt8(0x2a, 0);
    buf.writeUInt8(0x02, 1);
    buf.writeBigUInt64LE(bigIn, 2);
    buf.writeBigUInt64LE(bigOut, 10);
    buf.writeUInt16LE(50, 18);
    buf.writeUInt8(1, 20);
    buf.writeUInt16LE(0, 21);
    const body = (await fixtureFor(REAL_TAKER))
      .replaceAll('"amount": 1000000000', `"amount": ${bigIn}`)
      .replaceAll('"inAmount": 1000000000', `"inAmount": ${bigIn}`)
      .replaceAll('"outAmount": 100781959', `"outAmount": ${bigOut}`)
      .replace("KgIAypo7AAAAAIfPAQYAAAAAMgABAAA=", buf.toString("base64"));

    const { provider, ctx } = setup({
      [`GET ${url}`]: { body, headers: { "content-type": "application/json" } },
    });
    const quoted = await provider.quote(req, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote.out).toBe(bigOut);
  });

  it("maps 404 code -7 to no_route, 401 to unavailable, and 429 Retry-After into pace back-off", async () => {
    const req: QuoteRequest = { ...solToUsdc, taker: REAL_TAKER };
    const url = titanSwapUrl(TITAN_BASE_URL, req, address(REAL_TAKER), "quote").toString();

    const noRoute = setup({
      [`GET ${url}`]: { status: 404, json: loadFixture(FIXTURES, "error-no-route.docs.json") },
    });
    expect(await noRoute.provider.quote(req, noRoute.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const unauth = setup({
      [`GET ${url}`]: { status: 401, json: loadFixture(FIXTURES, "error-unauthorized.docs.json") },
    });
    expect(await unauth.provider.quote(req, unauth.ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });

    const limited = setup({
      [`GET ${url}`]: {
        status: 429,
        json: loadFixture(FIXTURES, "error-rate-limited.docs.json"),
        headers: { "retry-after": "15" },
      },
    });
    expect(await limited.provider.quote(req, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    limited.clock.advance(10_000);
    expect(await limited.provider.quote(req, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(limited.calls).toHaveLength(1);
  });

  it("paces at Sandbox 1 req/s and refuses foreign build payloads", async () => {
    const req: QuoteRequest = { ...solToUsdc, taker: REAL_TAKER };
    const url = titanSwapUrl(TITAN_BASE_URL, req, address(REAL_TAKER), "quote").toString();
    const body = await fixtureFor(REAL_TAKER);
    const { provider, ctx, calls, timers } = setup({
      [`GET ${url}`]: { body, headers: { "content-type": "application/json" } },
    });

    const first = await provider.quote(req, ctx);
    if (!first.ok) throw new Error(first.status);
    // Second call waits for the 1 s Sandbox slot; a third simultaneous call exceeds QUOTE_MAX_WAIT_MS.
    const second = provider.quote(req, ctx);
    const third = await provider.quote(req, ctx);
    expect(third).toEqual({ ok: false, status: "paced" });
    timers.tick(1_000);
    expect((await second).ok).toBe(true);
    expect(calls).toHaveLength(2);

    expect(
      await provider.build({ ...first.quote, payload: { provider: "jupiter" } }, REAL_TAKER, ctx),
    ).toEqual({ ok: false, status: "invalid_response" });
  });

  it("forwards future expiresAtMs and rejects already-expired responses on quote and build", async () => {
    const req: QuoteRequest = { ...solToUsdc, taker: REAL_TAKER };
    const qUrl = titanSwapUrl(TITAN_BASE_URL, req, address(REAL_TAKER), "quote").toString();
    const bUrl = titanSwapUrl(TITAN_BASE_URL, req, address(REAL_TAKER), "build").toString();
    const base = await fixtureFor(REAL_TAKER);
    const withExpiry = (ms: number) =>
      base.replace(
        '"computeUnitsSafe": 171486',
        `"computeUnitsSafe": 171486, "expiresAtMs": ${ms}`,
      );

    // Future expiresAtMs is preserved on quote; build refuses an already-expired rebuild.
    const live = setup({
      [`GET ${qUrl}`]: () => ({
        body: withExpiry(live.clock.now() + 5_000),
        headers: { "content-type": "application/json" },
      }),
      [`GET ${bUrl}`]: () => ({
        body: withExpiry(live.clock.now()),
        headers: { "content-type": "application/json" },
      }),
    });
    const quoted = await live.provider.quote(req, live.ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote.expiresAt).toBe(live.clock.now() + 5_000);
    live.clock.advance(1_000);
    expect(await live.provider.build(quoted.quote, REAL_TAKER, live.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // Quote that expires in flight during round-trip latency is also refused.
    const stale = setup({
      [`GET ${qUrl}`]: () => {
        const exp = stale.clock.now() + 200;
        stale.clock.advance(250);
        return { body: withExpiry(exp), headers: { "content-type": "application/json" } };
      },
    });
    expect(await stale.provider.quote(req, stale.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
    expect(stale.log.entries.some((e) => e.fields["reason"] === "expired")).toBe(true);
  });

  it("enforces timeout, caller abort, body cap, redirect refusal, non-JSON 200 and log redaction", async () => {
    const req: QuoteRequest = { ...solToUsdc, taker: REAL_TAKER };
    const url = titanSwapUrl(TITAN_BASE_URL, req, address(REAL_TAKER), "quote").toString();
    const secretKey = "titan-secret-value-never-log";

    // Timeout via injected timers and timer cleanup on completion.
    let fetchEntered: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => {
      fetchEntered = resolve;
    });
    const hanging = (request: Request) =>
      new Promise<Response>((_, reject) => {
        request.signal.addEventListener("abort", () => reject(new Error("aborted")));
        fetchEntered?.();
      });
    const slow = setup({ [`GET ${url}`]: hanging }, secretKey);
    const pending = slow.provider.quote(req, slow.ctx);
    await entered;
    slow.timers.tick(PROVIDER_TIMEOUT_MS);
    expect(await pending).toEqual({ ok: false, status: "timeout" });
    expect(slow.timers.pending()).toBe(0);

    // Caller abort before and during fetch.
    const preAborted = new AbortController();
    preAborted.abort();
    const before = setup({ [`GET ${url}`]: { body: "{}" } }, secretKey, preAborted.signal);
    expect(await before.provider.quote(req, before.ctx)).toEqual({ ok: false, status: "timeout" });
    expect(before.calls).toHaveLength(0);

    const midAbort = new AbortController();
    const during = setup(
      {
        [`GET ${url}`]: (request: Request) =>
          new Promise<Response>((_, reject) => {
            request.signal.addEventListener("abort", () => reject(new Error("aborted")));
            midAbort.abort();
          }),
      },
      secretKey,
      midAbort.signal,
    );
    expect(await during.provider.quote(req, during.ctx)).toEqual({ ok: false, status: "timeout" });
    expect(during.timers.pending()).toBe(0);

    // 1 MiB cap: declared content-length and streamed body without content-length.
    const declaredBig = setup({
      [`GET ${url}`]: () =>
        new Response("{}", { headers: { "content-length": String(MAX_PROVIDER_BODY_BYTES + 1) } }),
    });
    expect(await declaredBig.provider.quote(req, declaredBig.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const chunk = new Uint8Array(64 * 1024).fill(0x20);
    let sent = 0;
    let cancelled = false;
    const streamedBig = setup({
      [`GET ${url}`]: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              if (sent > MAX_PROVIDER_BODY_BYTES + chunk.byteLength) return controller.close();
              controller.enqueue(chunk);
              sent += chunk.byteLength;
            },
            cancel() {
              cancelled = true;
            },
          }),
        ),
    });
    expect(await streamedBig.provider.quote(req, streamedBig.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
    expect(cancelled).toBe(true);

    // Binary MessagePack / invalid UTF-8 and non-JSON 200 bodies are refused.
    const msgpack = setup({
      [`GET ${url}`]: () =>
        new Response(new Uint8Array([0x81, 0xa2, 0x6f, 0x6b, 0xff]), {
          status: 200,
          headers: { "content-type": "application/vnd.msgpack" },
        }),
    });
    expect(await msgpack.provider.quote(req, msgpack.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // Network error / refused redirect maps to unavailable.
    const netErr = setup({
      [`GET ${url}`]: () => {
        throw new TypeError("redirect refused");
      },
    });
    expect(await netErr.provider.quote(req, netErr.ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });

    // Outbound request sets redirect: "error" and logs never leak x-api-key, query or taker.
    const ok = setup(
      {
        [`GET ${url}`]: {
          body: await fixtureFor(REAL_TAKER),
          headers: { "content-type": "application/json" },
        },
      },
      secretKey,
    );
    expect((await ok.provider.quote(req, ok.ctx)).ok).toBe(true);
    expect(ok.timers.pending()).toBe(0);
    expect(ok.calls[0]?.request.redirect).toBe("error");
    const logged = JSON.stringify([...ok.log.entries, ...slow.log.entries]);
    expect(logged).not.toContain(secretKey);
    expect(logged).not.toContain("inputMint=");
    expect(logged).not.toContain(REAL_TAKER);
  });

  it("answers needs_wallet without a stand-in and unavailable for an unreviewed mint", async () => {
    const { provider, ctx, calls } = setup({});
    const unknown = mint("11111111111111111111111111111112");
    expect(await provider.quote({ ...solToUsdc, sell: unknown, taker: null }, ctx)).toEqual({
      ok: false,
      status: "needs_wallet",
    });
    expect(await provider.quote({ ...solToUsdc, sell: unknown, taker: REAL_TAKER }, ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });
    expect(calls).toHaveLength(0);
  });
});
