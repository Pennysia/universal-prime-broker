import { PLAN_PROFILES } from "@upb/coingecko/plan";
import type { CoinGecko } from "@upb/coingecko/types";
import { parseConfig } from "@upb/config/parse";
import { decode } from "@upb/core/contract/codec";
import { QuoteBookSchema } from "@upb/core/contract/quote";
import { SOL_MINT } from "@upb/core/fees";
import {
  type Lamports,
  type Mint,
  type Price,
  type PriceE18,
  raw,
  unixMs,
} from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { ProviderId, QuoteRequest } from "@upb/core/model/offer";
import type { Provider, ProviderQuote, QuoteResult } from "@upb/sources/types";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { ServiceApis } from "../../apis";
import { errorCode, routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  unwiredCoinGecko,
  unwiredOrderStore,
  unwiredReportStore,
  unwiredRpc,
} from "../../infra/unwired";
import type { ModuleContext } from "../../module";
import { HARD_DEADLINE_MS, SOFT_DEADLINE_MS } from "./fanout";
import { createQuoteModule } from "./module";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Mint;
const PAYLOAD = "RAW-PROVIDER-PAYLOAD";
const QUERY = `/api/v1/quote?sell=${SOL_MINT}&buy=${USDC}&amount=1000000000&slippageBps=50`;

type Answer = (request: QuoteRequest, signal: AbortSignal) => Promise<QuoteResult>;

function fixtureProvider(id: ProviderId, answer: Answer): Provider & { calls: number } {
  const provider = {
    id,
    kind: "aggregator" as const,
    needsKey: false,
    needsWallet: false,
    rules: [],
    calls: 0,
    quote: (request: QuoteRequest, ctx: { signal: AbortSignal }) => {
      provider.calls++;
      return answer(request, ctx.signal);
    },
    build: async () => ({ ok: false as const, status: "unavailable" as const }),
  };
  return provider;
}

function quoted(id: ProviderId, out: bigint, quotedAt: number): QuoteResult {
  const quote: ProviderQuote = {
    provider: id,
    out: raw(out),
    providerMin: raw((out * 995n) / 1000n),
    route: [{ venue: `${id} pool`, inMint: SOL_MINT, outMint: USDC, shareBps: 10_000 }],
    fees: [],
    providerImpactPct: -0.01,
    quotedAt: unixMs(quotedAt),
    expiresAt: null,
    routeHash: `${id}-1`,
    payload: { transaction: PAYLOAD },
  };
  return { ok: true, quote };
}

function usd(mint: Mint, cents: bigint, observedAt: number): Observed<Price> {
  return {
    value: { value: (cents * 10n ** 16n) as PriceE18, base: mint, quote: "usd" },
    source: { id: "coingecko", endpoint: "simple token price" },
    observedAt: unixMs(observedAt),
    fetchedAt: unixMs(observedAt),
  };
}

function setup(make: (now: () => number) => Provider[], shopPrices?: CoinGecko["shopPrices"]) {
  const clock = fixedClock();
  const providers = make(() => clock.now());
  const log = captureLog();
  const timers = fakeTimers(clock);
  const priceCalls: Mint[][] = [];
  const coingecko: CoinGecko = {
    ...unwiredCoinGecko(clock),
    plan: () => ({ state: "resolved", profile: PLAN_PROFILES.keyless, resolvedAt: clock.now() }),
    shopPrices: async (mints) => {
      priceCalls.push([...mints]);
      if (shopPrices !== undefined) return shopPrices(mints);
      const at = clock.now() - 10_000;
      return new Map([
        [SOL_MINT, usd(SOL_MINT, 15_000n, at)],
        [USDC, usd(USDC, 100n, at)],
      ]);
    },
  };
  const rpc = {
    ...unwiredRpc(),
    getMinimumBalanceForRentExemption: async (size: number) =>
      (size === 165 ? 2_039_280n : 2_074_080n) as Lamports,
  };
  let next = 0;
  const ctx: ModuleContext = {
    config: parseConfig({ NODE_ENV: "test" }),
    clock,
    log,
    random: (n) => Uint8Array.from({ length: n }, () => next++ & 0xff),
    timers,
    rpc,
    coingecko,
    providers: {
      list: () => providers,
      get: (id) => providers.find((p) => p.id === id) ?? null,
      rules: () => [],
    },
    cache: createCacheFactory({ clock, log, timers }),
    stores: { orders: unwiredOrderStore(), reports: unwiredReportStore() },
    services: {
      get: <Id extends keyof ServiceApis>(id: Id): ServiceApis[Id] => {
        throw new Error(`unexpected service ${id}`);
      },
    },
  };
  // Any network call from these tests is a bug: the fixture fetch refuses everything.
  const instance = createQuoteModule({ fetch: fixtureFetch({}).fetch }).create(ctx);
  const app = routeHarness(instance.routes, { clock, log, timers });
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  return { app, instance, clock, timers, flush, priceCalls, log };
}

async function bookOf(response: Response) {
  const text = await response.text();
  const decoded = decode(QuoteBookSchema, text);
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return { text, book: decoded.value };
}

const ok =
  (id: ProviderId, out: bigint, now: () => number): Answer =>
  async () =>
    quoted(id, out, now());

describe("GET /api/v1/quote", () => {
  it("returns a ranked book with fees, net, vs market and every outcome; no payloads", async () => {
    const { app, instance, flush } = setup((now) => [
      fixtureProvider("jupiter", ok("jupiter", 149_000_000n, now)),
      fixtureProvider("raptor", ok("raptor", 149_250_000n, now)),
      fixtureProvider("raydium", async () => ({ ok: false, status: "no_route" })),
    ]);
    await instance.start?.();
    await flush();

    const response = await app.fetch(QUERY);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { text, book } = await bookOf(response);
    expect(text).not.toContain(PAYLOAD);
    expect(text).not.toContain("payload");
    expect(book.rankedBy).toBe("net");
    expect(book.offers.map((o) => o.id)).toEqual(["raptor:raptor-1", "jupiter:jupiter-1"]);
    expect(book.outcomes).toEqual([
      { provider: "jupiter", status: "ok", ms: 0 },
      { provider: "raptor", status: "ok", ms: 0 },
      { provider: "raydium", status: "no_route", ms: 0 },
    ]);
    const best = book.offers[0];
    expect(best?.fees.map((f) => f.kind)).toEqual(["base", "priority", "tip", "account_rent"]);
    expect(best?.floor.raw).toBe(148_503_750n);
    // 10,600 lamports of base, priority and tip at $150 per SOL: 1,590 USDC raw.
    expect(best?.net).toMatchObject({ gross: 149_250_000n, fees: 1_590n, net: 149_248_410n });
    expect(best?.vsMarket).toEqual({ costCentiBps: 5_000n, reason: null, gateKnown: true });
    expect(book.reference.marketOut).toBe(150_000_000n);
    expect(book.quoteId).toMatch(/^q_[A-Za-z0-9_-]{22}$/);
    expect(instance.api.providerStatus("raydium")).toBe("no_route");
    expect(instance.api.providerStatus("zerox")).toBeNull();
  });

  it("shares one fan-out between equal requests within 4 s", async () => {
    const made: (Provider & { calls: number })[] = [];
    const { app, clock, priceCalls } = setup((now) => {
      made.push(fixtureProvider("jupiter", ok("jupiter", 149_000_000n, now)));
      return made;
    });
    const jupiter = made[0] as Provider & { calls: number };
    const first = await bookOf(await app.fetch(QUERY));
    clock.advance(3_999);
    const second = await bookOf(await app.fetch(QUERY));
    expect(second.book.quoteId).toBe(first.book.quoteId);
    expect(jupiter.calls).toBe(1);
    expect(priceCalls).toEqual([[SOL_MINT, USDC]]);
    clock.advance(1);
    const third = await bookOf(await app.fetch(QUERY));
    expect(third.book.quoteId).not.toBe(first.book.quoteId);
    expect(jupiter.calls).toBe(2);
  });

  it("cuts a slow provider at the soft deadline and still answers", async () => {
    const { app, timers, flush } = setup((now) => [
      fixtureProvider("jupiter", ok("jupiter", 149_000_000n, now)),
      fixtureProvider(
        "raydium",
        (_request, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      ),
    ]);
    const pending = app.fetch(QUERY);
    await flush();
    timers.tick(SOFT_DEADLINE_MS);
    const { book } = await bookOf(await pending);
    expect(book.outcomes).toEqual([
      { provider: "jupiter", status: "ok", ms: 0 },
      { provider: "raydium", status: "timeout", ms: SOFT_DEADLINE_MS },
    ]);
  });

  it("answers no_offers with each provider's status when nothing is offered", async () => {
    const { app } = setup(() => [
      fixtureProvider("jupiter", async () => ({ ok: false, status: "rate_limited" })),
      fixtureProvider("raptor", async () => {
        throw new Error("boom");
      }),
    ]);
    const response = await app.fetch(QUERY);
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string; detail: unknown } };
    expect(body.error.code).toBe("no_offers");
    expect(body.error.detail).toEqual({ jupiter: "rate_limited", raptor: "unavailable" });
  });

  it("refuses bad requests before asking anyone", async () => {
    let calls = 0;
    const { app } = setup((now) => {
      const p = fixtureProvider("jupiter", ok("jupiter", 1n, now));
      const quote = p.quote;
      p.quote = (request, ctx) => {
        calls++;
        return quote(request, ctx);
      };
      return [p];
    });
    const unlisted = "11111111111111111111111111111111";
    const cases: [string, string][] = [
      [`/api/v1/quote?sell=${SOL_MINT}&buy=${SOL_MINT}&amount=1&slippageBps=50`, "query"],
      [`/api/v1/quote?sell=${SOL_MINT}&buy=${USDC}&amount=0&slippageBps=50`, "query"],
      [`/api/v1/quote?sell=${SOL_MINT}&buy=${USDC}&amount=1&slippageBps=5000`, "query"],
      [
        `/api/v1/quote?sell=${SOL_MINT}&buy=${unlisted}&amount=1&slippageBps=50`,
        "buy_not_reviewed",
      ],
      [`/api/v1/quote?sell=${unlisted}&buy=${USDC}&amount=1&slippageBps=50`, "sell_not_reviewed"],
    ];
    for (const [path, reason] of cases) {
      const response = await app.fetch(path);
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe("bad_request");
      const body = (await response.json()) as { error: { detail: { reason: string } } };
      expect(body.error.detail.reason).toBe(reason);
    }
    expect(calls).toBe(0);
  });

  it("answers at the hard deadline without a reference when prices never come", async () => {
    const { app, timers, flush } = setup(
      (now) => [fixtureProvider("jupiter", ok("jupiter", 149_000_000n, now))],
      () => new Promise(() => undefined),
    );
    const pending = app.fetch(QUERY);
    await flush();
    timers.tick(HARD_DEADLINE_MS);
    const { book } = await bookOf(await pending);
    expect(book.reference).toEqual({ sell: null, buy: null, marketOut: null });
    expect(book.rankedBy).toBe("gross");
    expect(book.offers[0]?.vsMarket.reason).toBe("no_reference");
  });
});

describe("QuoteApi.loadQuotedOffer", () => {
  it("loads the offer as quoted, server-side, until it expires (then null → quote_expired)", async () => {
    const { app, instance, clock } = setup((now) => [
      fixtureProvider("jupiter", ok("jupiter", 149_000_000n, now)),
    ]);
    const { book } = await bookOf(await app.fetch(QUERY));
    const offer = book.offers[0];
    if (offer === undefined) throw new Error("expected an offer");
    const quoted = instance.api.loadQuotedOffer(book.quoteId, offer.id, clock.now());
    expect(quoted?.offer).toEqual(offer);
    expect(quoted?.request).toEqual(book.request);
    expect(quoted?.book).toEqual({
      quoteId: book.quoteId,
      reference: book.reference,
      createdAt: book.createdAt,
    });
    expect(JSON.stringify(quoted?.providerQuote.payload)).toContain(PAYLOAD);

    const justBefore = unixMs(offer.expiresAt - 1);
    expect(instance.api.loadQuotedOffer(book.quoteId, offer.id, justBefore)).not.toBeNull();
    expect(instance.api.loadQuotedOffer(book.quoteId, offer.id, offer.expiresAt)).toBeNull();
    expect(instance.api.loadQuotedOffer(book.quoteId, "raptor:x", clock.now())).toBeNull();
    expect(instance.api.loadQuotedOffer("q_unknown000000000000", offer.id, clock.now())).toBeNull();
  });
});

describe("QuoteApi.recordPrioritySample", () => {
  /** The priority line of a fresh book (each request gets a new amount, so no cache hit). */
  async function priorityAt(
    s: ReturnType<typeof setup>,
    amount: number,
  ): Promise<bigint | undefined> {
    const path = QUERY.replace("amount=1000000000", `amount=${amount}`);
    const { book } = await bookOf(await s.app.fetch(path));
    return book.offers[0]?.fees.find((f) => f.kind === "priority")?.amount.raw;
  }

  it("prices priority from the build sample while it is at most 60 s old", async () => {
    const s = setup((now) => [fixtureProvider("jupiter", ok("jupiter", 149_000_000n, now))]);
    expect(await priorityAt(s, 1)).toBe(600n); // the floor: 1,000 µL × 600,000 CU
    s.instance.api.recordPrioritySample({ microLamportsPerCu: 50_000n, at: s.clock.now() });
    const ages: [number, bigint][] = [
      [0, 30_000n],
      [30_000, 30_000n],
      [30_000, 30_000n], // 60 s old: still used
      [1, 600n], // 60.001 s old: back to the floor
    ];
    let amount = 2;
    for (const [advance, expected] of ages) {
      s.clock.advance(advance);
      expect(await priorityAt(s, amount++)).toBe(expected);
    }
  });

  it("keeps the newest sample and ignores malformed ones", async () => {
    const s = setup((now) => [fixtureProvider("jupiter", ok("jupiter", 149_000_000n, now))]);
    const at = s.clock.now();
    s.instance.api.recordPrioritySample({ microLamportsPerCu: 20_000n, at });
    s.instance.api.recordPrioritySample({ microLamportsPerCu: 90_000n, at: unixMs(at - 1) });
    s.instance.api.recordPrioritySample({ microLamportsPerCu: -1n, at });
    expect(await priorityAt(s, 1)).toBe(12_000n);
  });
});
