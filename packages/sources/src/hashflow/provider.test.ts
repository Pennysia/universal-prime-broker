import { floorAfterSlippage } from "@upb/core/bps";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureHandler, type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { onlyTakerSigns, startsWith } from "../instruction";
import type { ProviderContext } from "../types";
import { marketMakersUrl, priceLevelsUrl, rfqUrl } from "./auth";
import {
  HASHFLOW_BASE_URL,
  HASHFLOW_PROGRAM,
  HASHFLOW_RFQ_PACE,
  MARKET_MAKERS_TTL_MS,
  MIN_FIRM_VALIDITY_MS,
  TRADE,
} from "./program";
import { createHashflowProvider } from "./provider";
import { HASHFLOW_RULES } from "./rules";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("GKTjXZ6FdiWBdQdqBrwNNxq7GbskqzMRoGikXtSXBNjd");
const OTHER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOURCE = "upb-spot";
const KEY = "hf-secret-test-key";
/** 60 s before the fixture's quoteExpiry (1796956860). */
const NOW = 1_796_956_800_000;

const MM_URL = `GET ${marketMakersUrl(HASHFLOW_BASE_URL, SOURCE)}`;
const LEVELS_URL = `GET ${priceLevelsUrl(HASHFLOW_BASE_URL, SOURCE, ["mm-alpha", "mm-beta"], SOL)}`;
const RFQ_URL = `POST ${rfqUrl(HASHFLOW_BASE_URL)}`;

const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

const mmJson = () => loadFixture(FIXTURES, "market-makers.docs.json");
const levelsJson = () => loadFixture(FIXTURES, "price-levels.docs.json");
function rfqJson(patch?: { trader?: string; quoteTokenAmount?: string; quoteExpiry?: number }) {
  const doc = JSON.parse(JSON.stringify(loadFixture(FIXTURES, "rfq-sol-usdc.docs.json"))) as {
    quotes: [{ quoteData: Record<string, unknown> }];
  };
  if (patch?.trader !== undefined) doc.quotes[0].quoteData["trader"] = patch.trader;
  if (patch?.quoteTokenAmount !== undefined) {
    doc.quotes[0].quoteData["quoteTokenAmount"] = patch.quoteTokenAmount;
  }
  if (patch?.quoteExpiry !== undefined) doc.quotes[0].quoteData["quoteExpiry"] = patch.quoteExpiry;
  return doc;
}

function setup(routes: Record<string, FixtureResponse | FixtureHandler>, now = NOW) {
  const clock = fixedClock(now);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const provider = createHashflowProvider({
    key: secret(KEY),
    source: SOURCE,
    clock,
    timers,
    rules: HASHFLOW_RULES,
  });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, timers, log };
}

/** Advances fake time only while a timer is pending so threadpool work never exhausts the loop. */
async function drive<T>(
  promise: Promise<T>,
  timers: { tick(ms: number): void; pending(): number },
): Promise<T> {
  let done = false;
  const result = promise.finally(() => {
    done = true;
  });
  let pendingTurns = 0;
  let ticks = 0;
  while (!done && ticks < 800) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (done) break;
    if (timers.pending() === 0) {
      pendingTurns = 0;
      continue;
    }
    pendingTurns += 1;
    if (pendingTurns >= 5) {
      pendingTurns = 0;
      ticks += 1;
      timers.tick(50);
    }
  }
  return result;
}

const noWalletReq: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(1_000_000_000n),
  slippageBps: 50,
  taker: null,
};

describe("createHashflowProvider", () => {
  it("quotes indicatively from price levels without a wallet, caches makers, and builds via fresh /rfq for the real taker", async () => {
    const { provider, ctx, calls, clock, timers } = setup({
      [MM_URL]: { json: mmJson() },
      [LEVELS_URL]: { json: levelsJson() },
      [RFQ_URL]: {
        json: rfqJson({ trader: OTHER, quoteExpiry: Math.floor((NOW + 120_000) / 1000) }),
      },
    });
    expect(provider.id).toBe("hashflow");
    expect(provider.kind).toBe("rfq");
    expect(provider.needsKey).toBe(true);
    expect(provider.needsWallet).toBe(false);

    const quoted = await drive(provider.quote(noWalletReq, ctx), timers);
    if (!quoted.ok) throw new Error(quoted.status);
    // 1 SOL at mm-beta 150.25 USDC/SOL -> 150_250_000 raw USDC
    expect(quoted.quote).toMatchObject({
      provider: "hashflow",
      out: 150_250_000n,
      providerMin: floorAfterSlippage(raw(150_250_000n), 50),
      fees: [],
      expiresAt: null,
    });
    expect(calls.map((c) => c.request.method)).toEqual(["GET", "GET"]);
    expect(calls[0]?.request.headers.get("authorization")).toBe(KEY);

    // Second indicative quote within 60 s reuses cached market-makers (only GET /price-levels)
    clock.advance(500);
    const second = await provider.quote(noWalletReq, ctx);
    expect(second.ok).toBe(true);
    expect(calls).toHaveLength(3);

    // After 60 s TTL, market-makers is refreshed
    clock.advance(MARKET_MAKERS_TTL_MS);
    const third = await drive(provider.quote(noWalletReq, ctx), timers);
    expect(third.ok).toBe(true);
    expect(calls).toHaveLength(5);

    // Build always requests a fresh firm /rfq for the real taker (OTHER)
    const built = await provider.build(quoted.quote, OTHER, ctx);
    if (!built.ok) throw new Error(built.status);
    const accounts = await takerAccounts(OTHER, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 150_250_000n,
      providerMin: 150_250_000n,
      lookupTables: [],
      cuHint: null,
      sourceAccount: accounts?.source,
      destinationAccount: accounts?.destination,
    });
    expect(built.parts.swap.programAddress).toBe(HASHFLOW_PROGRAM);
    expect(startsWith(built.parts.swap.data, TRADE)).toBe(true);
    expect(onlyTakerSigns(built.parts.swap, accounts?.taker ?? ("" as never))).toBe(true);
    expect(calls.at(-1)?.request.method).toBe("POST");
    expect(await calls.at(-1)?.request.json()).toMatchObject({
      source: SOURCE,
      rfqs: [{ trader: OTHER, baseTokenAmount: "1000000000" }],
    });
  });

  it("quotes firmly with a wallet via /rfq and sets expiresAt, then re-quotes at build", async () => {
    const { provider, ctx, calls, clock } = setup({
      [RFQ_URL]: { json: rfqJson({ trader: TAKER }) },
    });
    const req: QuoteRequest = { ...noWalletReq, taker: TAKER };
    const quoted = await provider.quote(req, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      out: 150_250_000n,
      providerMin: 150_250_000n,
      expiresAt: 1_796_956_860_000,
    });
    expect(calls).toHaveLength(1);

    clock.advance(1_000);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    expect(built.ok).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("refuses build when firm quote is worse than shown beyond slippage or < 15 s left", async () => {
    // Shown = 150_250_000, slippage 50 bps -> floor = 149_498_750; return 149_000_000 at build
    const worse = setup({
      [MM_URL]: { json: mmJson() },
      [LEVELS_URL]: { json: levelsJson() },
      [RFQ_URL]: { json: rfqJson({ trader: TAKER, quoteTokenAmount: "149000000" }) },
    });
    const q1 = await drive(worse.provider.quote(noWalletReq, worse.ctx), worse.timers);
    if (!q1.ok) throw new Error(q1.status);
    expect(await worse.provider.build(q1.quote, TAKER, worse.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });
    expect(worse.log.entries.some((e) => e.fields["reason"] === "worse_than_shown")).toBe(true);

    // Expiring in 14 s (< 15 s MIN_FIRM_VALIDITY_MS)
    const expSec = Math.floor((NOW + MIN_FIRM_VALIDITY_MS - 1_000) / 1000);
    const expiring = setup({
      [MM_URL]: { json: mmJson() },
      [LEVELS_URL]: { json: levelsJson() },
      [RFQ_URL]: { json: rfqJson({ trader: TAKER, quoteExpiry: expSec }) },
    });
    const q2 = await drive(expiring.provider.quote(noWalletReq, expiring.ctx), expiring.timers);
    if (!q2.ok) throw new Error(q2.status);
    expect(await expiring.provider.build(q2.quote, TAKER, expiring.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });
    expect(expiring.log.entries.some((e) => e.fields["reason"] === "expiring_soon")).toBe(true);
  });

  it("respects RFQ pacing, backs off on 429 Retry-After, and logs auth on 403", async () => {
    const req: QuoteRequest = { ...noWalletReq, taker: TAKER };
    const paced = setup({ [RFQ_URL]: { json: rfqJson({ trader: TAKER }) } });
    const first = await paced.provider.quote(req, paced.ctx);
    expect(first.ok).toBe(true);
    expect(paced.calls).toHaveLength(1);

    // Second /rfq waits for the 1 s interval; a third while that slot is held is paced.
    const secondPromise = paced.provider.quote(req, paced.ctx);
    expect(await paced.provider.quote(req, paced.ctx)).toEqual({ ok: false, status: "paced" });
    paced.timers.tick(HASHFLOW_RFQ_PACE.intervalMs - 1);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(paced.calls).toHaveLength(1);
    paced.timers.tick(1);
    const second = await secondPromise;
    if (!first.ok || !second.ok) throw new Error("expected paced RFQ quotes to succeed");
    expect(paced.calls).toHaveLength(2);
    expect(second.quote.quotedAt - first.quote.quotedAt).toBe(HASHFLOW_RFQ_PACE.intervalMs);

    let rfqCalls = 0;
    const busy = setup({
      [RFQ_URL]: () => {
        rfqCalls += 1;
        if (rfqCalls === 1) {
          return { status: 429, headers: { "retry-after": "20" }, body: "rate limit" };
        }
        return { json: rfqJson({ trader: TAKER }) };
      },
    });
    expect(await busy.provider.quote(req, busy.ctx)).toEqual({ ok: false, status: "rate_limited" });
    // Past the 10 s default back-off, still inside Retry-After: 20 s
    busy.clock.advance(HASHFLOW_RFQ_PACE.backOffMs + 5_000);
    expect(await busy.provider.quote(req, busy.ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(busy.calls).toHaveLength(1);
    // Once the full 20 s Retry-After window passes, traffic resumes
    busy.clock.advance(5_000);
    expect((await busy.provider.quote(req, busy.ctx)).ok).toBe(true);
    expect(busy.calls).toHaveLength(2);

    const auth = setup({
      [RFQ_URL]: loadFixture(FIXTURES, "error-auth-403.constructed.json") as FixtureResponse,
    });
    expect(await auth.provider.quote(req, auth.ctx)).toEqual({ ok: false, status: "unavailable" });
    expect(auth.log.entries.some((e) => e.fields["reason"] === "auth")).toBe(true);
  });

  it("backs off both discovery and RFQ gates when either endpoint returns 429", async () => {
    const fromDiscovery = setup({
      [MM_URL]: { json: mmJson() },
      [LEVELS_URL]: { status: 429, headers: { "retry-after": "30" }, body: "rate limit" },
      [RFQ_URL]: { json: rfqJson({ trader: TAKER }) },
    });
    expect(
      await drive(
        fromDiscovery.provider.quote(noWalletReq, fromDiscovery.ctx),
        fromDiscovery.timers,
      ),
    ).toEqual({ ok: false, status: "rate_limited" });
    const callsAfterDiscovery429 = fromDiscovery.calls.length;
    fromDiscovery.clock.advance(100);
    expect(
      await fromDiscovery.provider.quote({ ...noWalletReq, taker: TAKER }, fromDiscovery.ctx),
    ).toEqual({ ok: false, status: "rate_limited" });
    expect(fromDiscovery.calls).toHaveLength(callsAfterDiscovery429);

    const fromRfq = setup({
      [MM_URL]: { json: mmJson() },
      [LEVELS_URL]: { json: levelsJson() },
      [RFQ_URL]: { status: 429, headers: { "retry-after": "30" }, body: "rate limit" },
    });
    expect(await fromRfq.provider.quote({ ...noWalletReq, taker: TAKER }, fromRfq.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    fromRfq.clock.advance(100);
    expect(await fromRfq.provider.quote(noWalletReq, fromRfq.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(fromRfq.calls).toHaveLength(1);
  });

  it("refuses unreviewed mints without calling and refuses foreign payloads at build", async () => {
    const { provider, ctx, calls } = setup({});
    const unknown = mint("11111111111111111111111111111112");
    expect(await provider.quote({ ...noWalletReq, sell: unknown }, ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });
    expect(calls).toHaveLength(0);

    const fakeQuote = {
      provider: "hashflow" as const,
      out: raw(1n),
      providerMin: raw(1n),
      route: [],
      fees: [],
      providerImpactPct: null,
      quotedAt: NOW as never,
      expiresAt: null,
      routeHash: "abc",
      payload: { provider: "jupiter" },
    };
    expect(await provider.build(fakeQuote, TAKER, ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });
});
