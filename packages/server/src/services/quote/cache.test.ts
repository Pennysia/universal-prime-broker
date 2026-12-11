import { PLAN_PROFILES } from "@upb/coingecko/plan";
import type { CoinGecko } from "@upb/coingecko/types";
import { parseConfig } from "@upb/config/parse";
import { encode } from "@upb/core/contract/codec";
import { QuoteBookSchema } from "@upb/core/contract/quote";
import { SOL_MINT } from "@upb/core/fees";
import { type Mint, raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Offer, QuoteBook } from "@upb/core/model/offer";
import type { Provider, ProviderQuote } from "@upb/sources/types";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { ServiceApis } from "../../apis";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  unwiredCoinGecko,
  unwiredOrderStore,
  unwiredReportStore,
  unwiredRpc,
} from "../../infra/unwired";
import type { ModuleContext } from "../../module";
import { BOOK_TTL_MS, bookTtl, createQuoteCache, type QuoteEntry } from "./cache";
import { createQuoteModule, QUOTE_GLOBAL_LIMIT, QUOTE_WALLET_LIMIT } from "./module";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Mint;
const PAYLOAD = "PROVIDER-PAYLOAD-SERVER-ONLY";

function entry(now: UnixMs, expiresInMs: number, quoteId = "q_0123456789abcdef"): QuoteEntry {
  const expiresAt = unixMs(now + expiresInMs);
  const offer: Offer = {
    id: "jupiter:r1",
    provider: "jupiter",
    sell: { mint: SOL_MINT, raw: raw(1_000_000_000n) },
    out: { mint: USDC, raw: raw(150_000_000n) },
    floor: { raw: raw(149_250_000n), enforcedBy: "lighthouse" },
    fees: [],
    net: { gross: raw(150_000_000n), fees: raw(0n), net: raw(150_000_000n), conversion: [] },
    vsMarket: { costCentiBps: null, reason: "no_reference", gateKnown: false },
    route: { hops: [] },
    providerImpactPct: null,
    quotedAt: now,
    expiresAt,
  };
  const book: QuoteBook = {
    quoteId,
    request: {
      sell: SOL_MINT,
      buy: USDC,
      amount: raw(1_000_000_000n),
      slippageBps: 50,
      taker: null,
    },
    createdAt: now,
    expiresAt,
    rankedBy: "net",
    offers: [offer],
    outcomes: [{ provider: "jupiter", status: "ok", ms: 10 }],
    reference: { sell: null, buy: null, marketOut: null },
  };
  const quote = { provider: "jupiter", payload: { secret: PAYLOAD } } as unknown as ProviderQuote;
  return { book, quotes: new Map([[offer.id, quote]]) };
}

describe("bookTtl", () => {
  it("is min(4 s, expiry − 1 s − now)", () => {
    const now = unixMs(1_000_000);
    expect(bookTtl(entry(now, 10_000).book, now)).toBe(BOOK_TTL_MS);
    expect(bookTtl(entry(now, 3_000).book, now)).toBe(2_000);
    expect(bookTtl(entry(now, 1_000).book, now)).toBe(0);
  });
});

describe("createQuoteCache", () => {
  it("shares one load between equal requests while it runs", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    let loads = 0;
    let release: (e: QuoteEntry) => void = () => undefined;
    const load = () => {
      loads++;
      return new Promise<QuoteEntry>((resolve) => {
        release = resolve;
      });
    };
    const a = cache.get("k", load);
    const b = cache.get("k", load);
    release(entry(clock.now(), 10_000));
    expect(await a).toBe(await b);
    expect(loads).toBe(1);
  });

  it("reuses a resolved book for 4 s, then loads again", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    let loads = 0;
    const load = async () => {
      loads++;
      return entry(clock.now(), 10_000, `q_${String(loads).padStart(16, "0")}`);
    };
    const first = await cache.get("k", load);
    clock.advance(BOOK_TTL_MS - 1);
    expect(await cache.get("k", load)).toBe(first);
    clock.advance(1);
    expect(await cache.get("k", load)).not.toBe(first);
    expect(loads).toBe(2);
  });

  it("keeps a book that expires soon only until 1 s before its expiry", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    let loads = 0;
    const load = async () => {
      loads++;
      return entry(clock.now(), 2_500);
    };
    await cache.get("k", load);
    clock.advance(1_499);
    await cache.get("k", load);
    expect(loads).toBe(1);
    clock.advance(1);
    await cache.get("k", load);
    expect(loads).toBe(2);
  });

  it("never caches a failure, thrown at once or later", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    await expect(
      cache.get("k", () => {
        throw new Error("sync");
      }),
    ).rejects.toThrow("sync");
    await expect(
      cache.get("k", async () => Promise.reject(new Error("no_offers"))),
    ).rejects.toThrow("no_offers");
    expect(cache.size().flights).toBe(0);
    const ok = await cache.get("k", async () => entry(clock.now(), 10_000));
    expect(ok.book.offers).toHaveLength(1);
  });

  it("loads the quoted offer by id until it expires", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    const e = await cache.get("k", async () => entry(clock.now(), 10_000));
    const quoted = cache.loadQuotedOffer(e.book.quoteId, "jupiter:r1", clock.now());
    expect(quoted?.offer.id).toBe("jupiter:r1");
    expect(quoted?.request).toBe(e.book.request);
    expect(quoted?.book).toEqual({
      quoteId: e.book.quoteId,
      reference: e.book.reference,
      createdAt: e.book.createdAt,
    });
    expect(cache.loadQuotedOffer(e.book.quoteId, "raptor:r2", clock.now())).toBeNull();
    expect(cache.loadQuotedOffer("q_ffffffffffffffff", "jupiter:r1", clock.now())).toBeNull();
    expect(
      cache.loadQuotedOffer(e.book.quoteId, "jupiter:r1", unixMs(clock.now() + 9_999)),
    ).not.toBeNull();
    expect(
      cache.loadQuotedOffer(e.book.quoteId, "jupiter:r1", unixMs(clock.now() + 10_000)),
    ).toBeNull();
  });

  it("keeps provider payloads server-side: the encoded book has no field for them", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    const e = await cache.get("k", async () => entry(clock.now(), 10_000));
    const quoted = cache.loadQuotedOffer(e.book.quoteId, "jupiter:r1", clock.now());
    expect(JSON.stringify(quoted?.providerQuote.payload)).toContain(PAYLOAD);
    const sent = encode(QuoteBookSchema, e.book);
    expect(sent).not.toContain(PAYLOAD);
    expect(sent).not.toContain("payload");
    // Even an offer with a payload smuggled onto it loses it in the encoder.
    const offer = { ...(e.book.offers[0] as Offer), payload: PAYLOAD };
    const smuggled: QuoteBook = { ...e.book, offers: [offer] };
    expect(encode(QuoteBookSchema, smuggled)).not.toContain(PAYLOAD);
  });

  it("stays bounded and drops expired quotes", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock, maxEntries: 3 });
    for (let i = 0; i < 5; i++) {
      await cache.get(`k${i}`, async () =>
        entry(clock.now(), 10_000, `q_${String(i).padStart(16, "0")}`),
      );
    }
    expect(cache.size()).toEqual({ flights: 3, quotes: 3 });
    clock.advance(10_000);
    await cache.get("late", async () => entry(clock.now(), 10_000, "q_late000000000000"));
    expect(cache.size()).toEqual({ flights: 1, quotes: 1 });
  });

  it("never evicts a non-expired quote when an expired quote exists, even after an async load", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock, maxEntries: 2 });
    const longId = "q_long000000000000";
    const shortId = "q_short00000000000";
    const freshId = "q_fresh00000000000";
    await cache.get("long", async () => entry(clock.now(), 30_000, longId));
    await cache.get("short", async () => entry(clock.now(), 5_000, shortId));

    // Start a load while short is still valid; short expires before the load resolves.
    let release: (e: QuoteEntry) => void = () => undefined;
    const pending = cache.get(
      "fresh",
      () =>
        new Promise<QuoteEntry>((resolve) => {
          release = resolve;
        }),
    );
    clock.advance(5_000);
    release(entry(clock.now(), 30_000, freshId));
    await pending;

    // Expired shortId was swept before eviction; older longId stayed intact.
    expect(cache.size().quotes).toBe(2);
    expect(cache.loadQuotedOffer(longId, "jupiter:r1", clock.now())).not.toBeNull();
    expect(cache.loadQuotedOffer(freshId, "jupiter:r1", clock.now())).not.toBeNull();
    expect(cache.loadQuotedOffer(shortId, "jupiter:r1", clock.now())).toBeNull();
  });

  it("protects recently used quotes from cache-busting bursts via LRU", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock, maxEntries: 2 });
    const hotId = "q_hot0000000000000";
    const coldId = "q_cold000000000000";
    const bustId = "q_bust000000000000";
    await cache.get("hot", async () => entry(clock.now(), 30_000, hotId));
    await cache.get("cold", async () => entry(clock.now(), 30_000, coldId));
    // Re-read hot via get() (flight hit) so cold becomes least recently used.
    await cache.get("hot", async () => entry(clock.now(), 30_000, "q_unused0000000000"));
    await cache.get("bust", async () => entry(clock.now(), 30_000, bustId));

    expect(cache.loadQuotedOffer(hotId, "jupiter:r1", clock.now())).not.toBeNull();
    expect(cache.loadQuotedOffer(coldId, "jupiter:r1", clock.now())).toBeNull();

    // Reading hotId via loadQuotedOffer also promotes it ahead of bustId.
    const bust2Id = "q_bust200000000000";
    await cache.get("bust2", async () => entry(clock.now(), 30_000, bust2Id));
    expect(cache.loadQuotedOffer(hotId, "jupiter:r1", clock.now())).not.toBeNull();
    expect(cache.loadQuotedOffer(bustId, "jupiter:r1", clock.now())).toBeNull();
  });

  it("keeps in-flight single-flight entries when resolved flights can be evicted", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock, maxEntries: 2 });
    let slowLoads = 0;
    let release: (e: QuoteEntry) => void = () => undefined;
    const slow = cache.get("slow", () => {
      slowLoads++;
      return new Promise<QuoteEntry>((resolve) => {
        release = resolve;
      });
    });
    await cache.get("done", async () => entry(clock.now(), 10_000, "q_done000000000000"));
    // Bursting another key evicts "done" (resolved) rather than "slow" (in-flight).
    await cache.get("burst", async () => entry(clock.now(), 10_000, "q_burst00000000000"));
    const joined = cache.get("slow", async () => {
      slowLoads++;
      return entry(clock.now(), 10_000, "q_dup0000000000000");
    });
    release(entry(clock.now(), 10_000, "q_slow000000000000"));
    expect(await joined).toBe(await slow);
    expect(slowLoads).toBe(1);
  });

  it("drops expired books on loadQuotedOffer read and ignores already-expired loads", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock });
    const e = await cache.get("k", async () => entry(clock.now(), 5_000, "q_exp0000000000000"));
    expect(cache.size().quotes).toBe(1);
    clock.advance(5_000);
    expect(cache.loadQuotedOffer(e.book.quoteId, "jupiter:r1", clock.now())).toBeNull();
    expect(cache.size().quotes).toBe(0);

    await cache.get("stale", async () => entry(clock.now(), 0, "q_zero000000000000"));
    expect(cache.size().quotes).toBe(0);
    expect(() => createQuoteCache({ clock, maxEntries: 0 })).toThrow(RangeError);
  });

  it("reloads instead of returning a resolved flight whose quote was evicted from byId", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock, maxEntries: 2 });
    let releaseK1: (e: QuoteEntry) => void = () => undefined;
    const k1 = cache.get(
      "k1",
      () =>
        new Promise<QuoteEntry>((resolve) => {
          releaseK1 = resolve;
        }),
    );
    await cache.get("k2", async () => entry(clock.now(), 10_000, "q_2000000000000000"));
    await cache.get("k3", async () => entry(clock.now(), 10_000, "q_3000000000000000"));
    // Promote q2 so q3 is oldest in byId while k3 -> q3 stays in flights alongside in-flight k1.
    expect(cache.loadQuotedOffer("q_2000000000000000", "jupiter:r1", clock.now())).not.toBeNull();
    releaseK1(entry(clock.now(), 10_000, "q_1000000000000000"));
    await k1;
    expect(cache.loadQuotedOffer("q_3000000000000000", "jupiter:r1", clock.now())).toBeNull();

    // Re-requesting k3 must drop the stale flight and reload a buildable quote.
    let reloads = 0;
    const fresh = await cache.get("k3", async () => {
      reloads++;
      return entry(clock.now(), 10_000, "q_3fresh0000000000");
    });
    expect(reloads).toBe(1);
    expect(fresh.book.quoteId).toBe("q_3fresh0000000000");
    expect(cache.loadQuotedOffer(fresh.book.quoteId, "jupiter:r1", clock.now())).not.toBeNull();
  });

  it("reloads when short-TTL quotes evict a cached flight or a stored quote expires", async () => {
    const clock = fixedClock();
    const cache = createQuoteCache({ clock, maxEntries: 2 });
    await cache.get("k1", async () => entry(clock.now(), 10_000, "q_1000000000000000"));
    // Quotes with bookTtl <= 0 enter byId without entering flights and evict q1 from byId.
    await cache.get("short1", async () => entry(clock.now(), 500, "q_s100000000000000"));
    await cache.get("short2", async () => entry(clock.now(), 500, "q_s200000000000000"));
    const reloaded = await cache.get("k1", async () =>
      entry(clock.now(), 10_000, "q_1reloaded0000000"),
    );
    expect(reloaded.book.quoteId).toBe("q_1reloaded0000000");
    expect(cache.loadQuotedOffer(reloaded.book.quoteId, "jupiter:r1", clock.now())).not.toBeNull();

    // If byId holds an expired quote for a flight's quoteId, get() drops it and reloads.
    await cache.get("shared", async () => entry(clock.now(), 10_000, "q_dup0000000000000"));
    await cache.get("shorter", async () => entry(clock.now(), 2_000, "q_dup0000000000000"));
    clock.advance(2_000);
    const refreshed = await cache.get("shared", async () =>
      entry(clock.now(), 10_000, "q_fresh00000000000"),
    );
    expect(refreshed.book.quoteId).toBe("q_fresh00000000000");
  });
});

describe("quote route limits", () => {
  const WALLET_A = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
  const WALLET_B = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
  const queryOf = (amount = 1_000_000_000) =>
    `/api/v1/quote?sell=${SOL_MINT}&buy=${USDC}&amount=${amount}&slippageBps=50`;
  const BASE_QUERY = queryOf();

  function setupRoute(quoteFn?: Provider["quote"]) {
    const clock = fixedClock();
    const log = captureLog();
    const timers = fakeTimers(clock);
    const provider: Provider = {
      id: "jupiter",
      kind: "aggregator",
      needsKey: false,
      needsWallet: false,
      rules: [],
      quote:
        quoteFn ??
        (async () => ({
          ok: true,
          quote: {
            provider: "jupiter",
            out: raw(149_000_000n),
            providerMin: raw(148_255_000n),
            route: [{ venue: "pool", inMint: SOL_MINT, outMint: USDC, shareBps: 10_000 }],
            fees: [],
            providerImpactPct: -0.01,
            quotedAt: clock.now(),
            expiresAt: null,
            routeHash: "j1",
            payload: {},
          },
        })),
      build: async () => ({ ok: false, status: "unavailable" }),
    };
    const coingecko: CoinGecko = {
      ...unwiredCoinGecko(clock),
      plan: () => ({ state: "resolved", profile: PLAN_PROFILES.keyless, resolvedAt: clock.now() }),
      shopPrices: async () => new Map(),
    };
    let next = 0;
    const ctx: ModuleContext = {
      config: parseConfig({ NODE_ENV: "test" }),
      clock,
      log,
      random: (n) => Uint8Array.from({ length: n }, () => next++ & 0xff),
      timers,
      rpc: unwiredRpc(),
      coingecko,
      providers: {
        list: () => [provider],
        get: (id) => (id === "jupiter" ? provider : null),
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
    const instance = createQuoteModule({ fetch: fixtureFetch({}).fetch }).create(ctx);
    const app = routeHarness(instance.routes, { clock, log, timers });
    return { app, clock, instance };
  }

  it("enforces per-wallet rate limits across distinct client IPs when taker is set", async () => {
    const { app } = setupRoute();
    for (let i = 0; i < QUOTE_WALLET_LIMIT.burst; i++) {
      const res = await app.fetch(`${BASE_QUERY}&taker=${WALLET_A}`, `198.51.100.${i + 1}`);
      expect(res.status).toBe(200);
    }
    const limited = await app.fetch(`${BASE_QUERY}&taker=${WALLET_A}`, "198.51.100.99");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    const body = (await limited.json()) as { error: { code: string; detail: { scope: string } } };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.detail.scope).toBe("wallet");

    // Another wallet or an anonymous quote without taker is unaffected.
    expect((await app.fetch(`${BASE_QUERY}&taker=${WALLET_B}`, "198.51.100.98")).status).toBe(200);
    expect((await app.fetch(BASE_QUERY, "198.51.100.97")).status).toBe(200);
  });

  it("enforces global concurrency and per-minute limits on GET /api/v1/quote", async () => {
    const releases: (() => void)[] = [];
    const { app, clock } = setupRoute(
      () =>
        new Promise((resolve) => {
          releases.push(() =>
            resolve({
              ok: true,
              quote: {
                provider: "jupiter",
                out: raw(149_000_000n),
                providerMin: raw(148_255_000n),
                route: [{ venue: "pool", inMint: SOL_MINT, outMint: USDC, shareBps: 10_000 }],
                fees: [],
                providerImpactPct: -0.01,
                quotedAt: clock.now(),
                expiresAt: null,
                routeHash: "j1",
                payload: {},
              },
            }),
          );
        }),
    );
    const inFlight: Promise<Response>[] = [];
    for (let i = 0; i < QUOTE_GLOBAL_LIMIT.concurrency; i++) {
      inFlight.push(app.fetch(queryOf(1_000 + i), `198.51.100.${i + 1}`));
    }
    for (let i = 0; i < 10; i++) await Promise.resolve();
    const rejected = await app.fetch(queryOf(9_999), "198.51.100.200");
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get("retry-after")).toBe("1");
    for (const release of releases) release();
    const settled = await Promise.all(inFlight);
    expect(settled.every((r) => r.status === 200)).toBe(true);

    // Global perMinute cap stops requests across distinct clients once 120 are spent.
    const fast = setupRoute();
    for (let i = 0; i < QUOTE_GLOBAL_LIMIT.perMinute; i++) {
      const res = await fast.app.fetch(
        BASE_QUERY,
        `198.51.${Math.floor(i / 200)}.${(i % 200) + 1}`,
      );
      expect(res.status).toBe(200);
    }
    const overMinute = await fast.app.fetch(BASE_QUERY, "198.51.99.99");
    expect(overMinute.status).toBe(429);
  });
});
