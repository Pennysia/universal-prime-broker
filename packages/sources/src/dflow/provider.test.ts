import { readFileSync } from "node:fs";
import { mint, raw, type Wallet, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureHandler, type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { PROVIDER_TIMEOUT_MS } from "../http-source";
import type { ProviderContext } from "../types";
import { DFLOW_BASE_URL, DFLOW_DEV_BASE_URL, DFLOW_PROGRAM, DFLOW_SWAP2 } from "./program";
import {
  createDflowProvider,
  DFLOW_PACE,
  dflowHeaders,
  dflowQuoteUrl,
  dflowSwapInstructionsBody,
} from "./provider";
import { DFLOW_RULES } from "./rules";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SWAP_IX_ENDPOINT = "POST https://quote-api.dflow.net/swap-instructions";
const FIXTURE_TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const REAL_TAKER = wallet("gZjvqEawFmBAhcKQiKEimJGAf5ajzxVMiUx4k76H1Xm");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const UNREVIEWED = mint("11111111111111111111111111111112");

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};
const QUOTE_ENDPOINT = `GET ${dflowQuoteUrl(DFLOW_BASE_URL, request).toString()}`;

const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

function readFixture(name: string): string {
  return readFileSync(new URL(name, FIXTURES), "utf8");
}

function encodeSwap2(quotedOut: bigint, slippageBps: number, amount = 100_000_000n): string {
  const buf = Buffer.alloc(8 + 4 + 11 + 13);
  Buffer.from(DFLOW_SWAP2).copy(buf, 0);
  buf.writeUInt32LE(1, 8);
  buf.writeUInt8(0, 12); // WhirlpoolsSwap
  buf.writeBigUInt64LE(amount, 13);
  buf.writeUInt8(1, 21); // a_to_b
  buf.writeUInt8(1, 22); // orchestrator_flags
  buf.writeBigUInt64LE(quotedOut, 23);
  buf.writeUInt16LE(slippageBps, 31);
  buf.writeUInt16LE(0, 33);
  buf.writeUInt8(0, 35);
  return buf.toString("base64");
}

async function swapIxFor(taker: Wallet, quotedOut: bigint, slippageBps: number): Promise<string> {
  const from = await takerAccounts(FIXTURE_TAKER, SOL, USDC);
  const to = await takerAccounts(taker, SOL, USDC);
  if (from === null || to === null) throw new Error("reviewed mints");
  let text = readFixture("swap-instructions-sol-usdc.constructed.json");
  text = text
    .replaceAll(from.taker, to.taker)
    .replaceAll(from.source, to.source)
    .replaceAll(from.destination, to.destination);
  const parsed = JSON.parse(text) as { swapInstruction: { data: string } };
  parsed.swapInstruction.data = encodeSwap2(quotedOut, slippageBps);
  return JSON.stringify(parsed);
}

function setup(
  routes: Record<string, FixtureResponse | FixtureHandler>,
  key = "test-dflow-key-value",
  timersOn = true,
) {
  const clock = fixedClock();
  const inner = timersOn ? fakeTimers(clock) : null;
  let wakeOnTimer: ((ms: number) => void) | null = null;
  const timers =
    inner === null
      ? null
      : {
          ...inner,
          setTimeout(fn: () => void, ms: number) {
            const handle = inner.setTimeout(fn, ms);
            const wake = wakeOnTimer;
            wakeOnTimer = null;
            wake?.(ms);
            return handle;
          },
        };
  const nextTimer = () =>
    new Promise<number>((resolve) => {
      wakeOnTimer = resolve;
    });
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const provider = createDflowProvider({
    key: secret(key),
    clock,
    timers,
    rules: DFLOW_RULES,
  });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, timers: inner, nextTimer, log };
}

describe("dflow request builders", () => {
  it("builds x-api-key header, production /quote URL, and fee-free /swap-instructions body", () => {
    expect(dflowHeaders(secret("k-demo"))).toEqual({ "x-api-key": "k-demo" });

    const big = raw(9_007_199_254_740_993n);
    const url = dflowQuoteUrl(DFLOW_BASE_URL, { ...request, amount: big });
    expect(url.origin).toBe("https://quote-api.dflow.net");
    expect(url.pathname).toBe("/quote");
    expect(url.searchParams.get("inputMint")).toBe(SOL);
    expect(url.searchParams.get("outputMint")).toBe(USDC);
    expect(url.searchParams.get("amount")).toBe("9007199254740993");
    expect(url.searchParams.get("slippageBps")).toBe("50");
    expect(url.searchParams.get("transactionVersion")).toBe("v0");
    expect(url.searchParams.has("platformFeeBps")).toBe(false);
    expect(url.searchParams.has("sponsoredSwap")).toBe(false);

    const body = dflowSwapInstructionsBody(REAL_TAKER as never, { inAmount: "100" });
    expect(body).toEqual({
      userPublicKey: REAL_TAKER,
      quoteResponse: { inAmount: "100" },
      wrapAndUnwrapSol: false,
      transactionVersion: "v0",
      prioritizationFeeLamports: "disabled",
      dynamicComputeUnitLimit: false,
    });
    expect("destinationTokenAccount" in body).toBe(false);
    expect("sponsor" in body).toBe(false);
    expect("feeAccount" in body).toBe(false);
  });
});

describe("createDflowProvider", () => {
  it("quotes without a wallet and re-quotes at build for the real taker", async () => {
    let quoteCalls = 0;
    const quote1 = readFixture("quote-sol-usdc.constructed.json");
    const quote2Obj = JSON.parse(quote1) as Record<string, unknown>;
    quote2Obj["outAmount"] = "18600000";
    quote2Obj["otherAmountThreshold"] = "18507000";
    quote2Obj["minOutAmount"] = "18507000";
    const legs = quote2Obj["routePlan"] as Record<string, unknown>[];
    if (legs[0]) legs[0]["outAmount"] = "18600000";
    const quote2 = JSON.stringify(quote2Obj);
    const swapIxBody = await swapIxFor(REAL_TAKER, 18_600_000n, 50);

    let seenBody: Record<string, unknown> | null = null;
    const { provider, ctx, calls, timers, nextTimer, log } = setup({
      [QUOTE_ENDPOINT]: (req) => {
        expect(req.headers.get("x-api-key")).toBe("test-dflow-key-value");
        quoteCalls += 1;
        return new Response(quoteCalls === 1 ? quote1 : quote2, {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      [SWAP_IX_ENDPOINT]: async (req) => {
        expect(req.headers.get("x-api-key")).toBe("test-dflow-key-value");
        seenBody = JSON.parse(await req.text()) as Record<string, unknown>;
        return new Response(swapIxBody, {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    const quoted = await provider.quote(request, ctx);
    expect(quoted.ok).toBe(true);
    if (!quoted.ok) return;
    expect(quoted.quote).toMatchObject({
      provider: "dflow",
      out: 18_500_000n,
      providerMin: 18_407_500n,
      fees: [],
      expiresAt: null,
    });

    timers?.tick(DFLOW_PACE.intervalMs);
    // build() runs GET /quote (timeout timer 2500ms), then paces POST /swap-instructions (200ms).
    const firstTimeout = nextTimer();
    const buildPromise = provider.build(quoted.quote, REAL_TAKER, ctx);
    expect(await firstTimeout).toBe(PROVIDER_TIMEOUT_MS);
    const paceWait = nextTimer();
    expect(await paceWait).toBe(DFLOW_PACE.intervalMs);
    timers?.tick(DFLOW_PACE.intervalMs);
    const built = await buildPromise;
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const realAccounts = await takerAccounts(REAL_TAKER, SOL, USDC);
    expect(quoteCalls).toBe(2);
    expect(calls).toHaveLength(3);
    expect(built.parts.swap.programAddress).toBe(DFLOW_PROGRAM);
    expect(built.parts.quotedOut).toBe(18_600_000n);
    expect(built.parts.providerMin).toBe(18_507_000n);
    expect(built.parts.cuHint).toBeNull();
    expect(built.parts.sourceAccount).toBe(realAccounts?.source);
    expect(built.parts.destinationAccount).toBe(realAccounts?.destination);
    expect(seenBody).toMatchObject({
      userPublicKey: REAL_TAKER,
      wrapAndUnwrapSol: false,
      transactionVersion: "v0",
      prioritizationFeeLamports: "disabled",
      dynamicComputeUnitLimit: false,
      quoteResponse: { outAmount: "18600000" },
    });
    expect(JSON.stringify(log.entries)).not.toContain("test-dflow-key-value");
  });

  it("paces consecutive calls and enforces 429 Retry-After backoff in the gate", async () => {
    let n = 0;
    const { provider, ctx, calls, clock } = setup(
      {
        [QUOTE_ENDPOINT]: () => {
          n += 1;
          if (n === 2) {
            return new Response(JSON.stringify({ code: "rate_limited", msg: "slow down" }), {
              status: 429,
              headers: { "content-type": "application/json", "retry-after": "5" },
            });
          }
          return new Response(readFixture("quote-sol-usdc.constructed.json"), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      },
      "test-dflow-key-value",
      false,
    );

    expect((await provider.quote(request, ctx)).ok).toBe(true);
    // Without timers, a second call within DFLOW_PACE.intervalMs is answered `paced` immediately.
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "paced" });
    expect(calls).toHaveLength(1);

    clock.advance(DFLOW_PACE.intervalMs);
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(2);

    // Retry-After: 5 s blocks calls without touching fetch until 5 s elapse.
    clock.advance(4_999);
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(2);

    clock.advance(1);
    expect((await provider.quote(request, ctx)).ok).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it("maps no_route, auth failure (403), timeout, bad payload, and unreviewed mints", async () => {
    const noRoute = setup({
      [QUOTE_ENDPOINT]: {
        status: 400,
        body: JSON.stringify({ code: "route_not_found", msg: "No route" }),
      },
    });
    expect(await noRoute.provider.quote(request, noRoute.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const authFail = setup({ [QUOTE_ENDPOINT]: { status: 403, body: "" } });
    expect(await authFail.provider.quote(request, authFail.ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });

    const slow = setup({
      [QUOTE_ENDPOINT]: (req) =>
        new Promise<Response>((_resolve, reject) => {
          req.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    });
    const waitTimeout = slow.nextTimer();
    const pending = slow.provider.quote(request, slow.ctx);
    expect(await waitTimeout).toBe(PROVIDER_TIMEOUT_MS);
    slow.timers?.tick(PROVIDER_TIMEOUT_MS);
    expect(await pending).toEqual({ ok: false, status: "timeout" });

    const badPayload = setup({});
    expect(
      await badPayload.provider.build(
        {
          provider: "dflow",
          out: raw(1n),
          providerMin: raw(1n),
          route: [],
          fees: [],
          providerImpactPct: null,
          quotedAt: 0 as never,
          expiresAt: null,
          routeHash: "0000000000000000",
          payload: { provider: "other" },
        },
        REAL_TAKER,
        badPayload.ctx,
      ),
    ).toEqual({ ok: false, status: "invalid_response" });

    expect(
      await badPayload.provider.build(
        {
          provider: "dflow",
          out: raw(1n),
          providerMin: raw(1n),
          route: [],
          fees: [],
          providerImpactPct: null,
          quotedAt: 0 as never,
          expiresAt: null,
          routeHash: "0000000000000000",
          payload: { provider: "dflow", request: { ...request, buy: UNREVIEWED } },
        },
        REAL_TAKER,
        badPayload.ctx,
      ),
    ).toEqual({ ok: false, status: "unavailable" });
  });

  it("routes DFLOW_API_KEY=dev to the keyless developer host without x-api-key header", async () => {
    const devQuoteEndpoint = `GET ${dflowQuoteUrl(DFLOW_DEV_BASE_URL, request).toString()}`;
    let seenHeader: string | null = "unset";
    const { provider, ctx, calls } = setup(
      {
        [devQuoteEndpoint]: (req) => {
          seenHeader = req.headers.get("x-api-key");
          return new Response(readFixture("quote-sol-usdc.constructed.json"), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      },
      "dev",
      false,
    );
    const res = await provider.quote(request, ctx);
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(seenHeader).toBeNull();
  });
});
