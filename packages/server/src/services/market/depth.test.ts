import type { CoinGecko } from "@upb/coingecko/types";
import {
  E18,
  mint,
  type Price,
  type PriceE18,
  type Raw,
  raw,
  unixMs,
} from "@upb/core/model/amount";
import { MAX_AGE_MS, type Observed } from "@upb/core/model/observed";
import type { ProviderId, QuoteRequest } from "@upb/core/model/offer";
import type { Provider, ProviderRegistry, QuoteResult } from "@upb/sources/types";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory } from "../../infra/cache";
import {
  computeImpactBps,
  createDepthLoader,
  DEPTH_FRESH_MS,
  DEPTH_TIERS_USD,
  USDC_MINT,
} from "./depth";
import { computeVsReferenceBps } from "./depth-ref";

const SOL = mint("So11111111111111111111111111111111111111112");
const UNKNOWN_MINT = mint("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const NOW = unixMs(1_700_000_000_000);

function makeProvider(
  id: ProviderId,
  quoteFn: (req: QuoteRequest) => Promise<QuoteResult>,
  needsWallet = false,
): Provider {
  return {
    id,
    kind: "aggregator",
    needsKey: false,
    needsWallet,
    rules: [],
    quote: (req) => quoteFn(req),
    build: async () => ({ ok: false, status: "unavailable" }),
  };
}

function makeRegistry(providers: readonly Provider[]): ProviderRegistry {
  return {
    list: () => providers,
    get: (id) => providers.find((p) => p.id === id) ?? null,
    rules: () => [],
  };
}

function okQuote(provider: ProviderId, out: Raw): QuoteResult {
  return {
    ok: true,
    quote: {
      provider,
      out,
      providerMin: out,
      route: [],
      fees: [],
      providerImpactPct: null,
      quotedAt: NOW,
      expiresAt: null,
      routeHash: "h",
      payload: null,
    },
  };
}

function obsPrice(
  base: typeof SOL,
  value: PriceE18,
  observedAt: ReturnType<typeof unixMs> | null,
): Observed<Price> {
  return {
    value: { base, quote: "usd", value },
    source: { id: "coingecko", endpoint: "CG simple/token_price" },
    observedAt,
    fetchedAt: NOW,
  };
}

describe("computeImpactBps & computeVsReferenceBps", () => {
  it("computes exact bigint price impact in basis points", () => {
    expect(
      computeImpactBps(
        { amountIn: 100_000_000n, out: 1_000n },
        { amountIn: 10_000_000_000n, out: 98_500n },
      ),
    ).toBe(150);
    expect(
      computeImpactBps(
        { amountIn: 100_000_000n, out: 1_000n },
        { amountIn: 100_000_000n, out: 1_000n },
      ),
    ).toBe(0);
    expect(
      computeImpactBps({ amountIn: 100_000_000n, out: 0n }, { amountIn: 1_000_000_000n, out: 10n }),
    ).toBeNull();
  });

  it("computes exact bigint vsReferenceBps against CoinGecko USD legs (cost and improvement)", () => {
    const usdc1 = E18 as PriceE18;
    const sol100 = (100n * E18) as PriceE18;
    // $100 USDC -> 0.99 SOL at $100 ref => +100 bps cost
    expect(
      computeVsReferenceBps({
        amountIn: 100_000_000n,
        out: 990_000_000n,
        targetDecimals: 9,
        usdcPriceUsdE18: usdc1,
        targetPriceUsdE18: sol100,
      }),
    ).toBe(100);
    // $100 USDC -> 1.005 SOL at $100 ref => -50 bps (price improvement vs global ref)
    expect(
      computeVsReferenceBps({
        amountIn: 100_000_000n,
        out: 1_005_000_000n,
        targetDecimals: 9,
        usdcPriceUsdE18: usdc1,
        targetPriceUsdE18: sol100,
      }),
    ).toBe(-50);
    // Non-$1 USDC ($0.999) + 0.999 SOL => exact 0 bps
    expect(
      computeVsReferenceBps({
        amountIn: 100_000_000n,
        out: 999_000_000n,
        targetDecimals: 9,
        usdcPriceUsdE18: ((999n * E18) / 1000n) as PriceE18,
        targetPriceUsdE18: sol100,
      }),
    ).toBe(0);
    // Non-positive fails closed
    expect(
      computeVsReferenceBps({
        amountIn: 100_000_000n,
        out: 0n,
        targetDecimals: 9,
        usdcPriceUsdE18: usdc1,
        targetPriceUsdE18: sol100,
      }),
    ).toBeNull();
  });
});

describe("createDepthLoader", () => {
  it("quotes all four USDC tiers across enabled providers, picks best output, and computes impact", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const fx = fixtureFetch({});

    const seenAmounts: bigint[] = [];
    const jupiter = makeProvider("jupiter", async (req) => {
      seenAmounts.push(req.amount);
      if (req.amount === 100_000_000n) return okQuote("jupiter", raw(1_000_000_000n));
      if (req.amount === 1_000_000_000n) return okQuote("jupiter", raw(9_950_000_000n));
      if (req.amount === 10_000_000_000n) return okQuote("jupiter", raw(98_000_000_000n));
      return { ok: false, status: "no_route" };
    });
    const raydium = makeProvider("raydium", async (req) => {
      if (req.amount === 1_000_000_000n) return okQuote("raydium", raw(9_980_000_000n));
      return { ok: false, status: "no_route" };
    });
    let walletProviderCalled = false;
    const rfq = makeProvider(
      "hashflow",
      async () => {
        walletProviderCalled = true;
        return okQuote("hashflow", raw(999_999_999_999n));
      },
      true,
    );

    const loader = createDepthLoader({
      providers: makeRegistry([jupiter, raydium, rfq]),
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      log,
    });

    const result = await loader.load(SOL);
    expect(walletProviderCalled).toBe(false);
    expect(seenAmounts).toEqual(DEPTH_TIERS_USD.map((usd) => BigInt(usd) * 1_000_000n));
    expect(result.quoteMint).toBe(USDC_MINT);
    expect(result.source).toBe("providers");
    expect(result.referencePriceUsd).toBeNull();
    expect(result.referenceReason).toBe("no_reference");
    expect(result.tiers).toEqual([
      {
        sizeUsd: 100,
        outRaw: "1000000000",
        impactBps: 0,
        vsReferenceBps: null,
        provider: "jupiter",
        available: true,
      },
      {
        sizeUsd: 1_000,
        outRaw: "9980000000",
        impactBps: 20,
        vsReferenceBps: null,
        provider: "raydium",
        available: true,
      },
      {
        sizeUsd: 10_000,
        outRaw: "98000000000",
        impactBps: 200,
        vsReferenceBps: null,
        provider: "jupiter",
        available: true,
      },
      {
        sizeUsd: 50_000,
        outRaw: null,
        impactBps: null,
        vsReferenceBps: null,
        provider: null,
        available: false,
      },
    ]);

    clock.advance(DEPTH_FRESH_MS - 1);
    await loader.load(SOL);
    expect(seenAmounts).toHaveLength(4);
  });

  it("computes vsReferenceBps with fresh CoinGecko shopPrices and fails closed when stale or unknown", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const fx = fixtureFetch({});

    const jupiter = makeProvider("jupiter", async (req) => {
      // At $100/SOL: $100 -> 1.002 SOL (-20 bps), $1k -> 9.95 SOL (+50 bps),
      // $10k -> 98 SOL (+200 bps), $50k -> 480 SOL (+400 bps)
      if (req.amount === 100_000_000n) return okQuote("jupiter", raw(1_002_000_000n));
      if (req.amount === 1_000_000_000n) return okQuote("jupiter", raw(9_950_000_000n));
      if (req.amount === 10_000_000_000n) return okQuote("jupiter", raw(98_000_000_000n));
      return okQuote("jupiter", raw(480_000_000_000n));
    });

    let refAgeMs = 10_000;
    const coingecko: Pick<CoinGecko, "shopPrices"> = {
      async shopPrices() {
        const obsAt = unixMs(clock.now() - refAgeMs);
        return new Map([
          [USDC_MINT, obsPrice(USDC_MINT, E18 as PriceE18, obsAt)],
          [SOL, obsPrice(SOL, (100n * E18) as PriceE18, obsAt)],
        ]);
      },
    };

    const loader = createDepthLoader({
      providers: makeRegistry([jupiter]),
      coingecko,
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      log,
    });

    const fresh = await loader.load(SOL);
    expect(fresh.referencePriceUsd).toBe("100");
    expect(fresh.referenceObservedAt).toBe(unixMs(NOW - 10_000));
    expect(fresh.referenceReason).toBeNull();
    expect(fresh.tiers.map((t) => t.vsReferenceBps)).toEqual([-20, 50, 200, 400]);

    // Stale reference (> MAX_AGE_MS.shopGate) fails closed on fresh request
    refAgeMs = MAX_AGE_MS.shopGate + 1;
    const staleCache = createCacheFactory({ clock, log, timers });
    const staleLoader = createDepthLoader({
      providers: makeRegistry([jupiter]),
      coingecko,
      fetch: fx.fetch,
      cache: staleCache,
      clock,
      timers,
      log,
    });
    const stale = await staleLoader.load(SOL);
    expect(stale.referencePriceUsd).toBeNull();
    expect(stale.referenceObservedAt).toBeNull();
    expect(stale.referenceReason).toBe("stale_reference");
    expect(stale.tiers.every((t) => t.vsReferenceBps === null)).toBe(true);

    // Unknown mint decimals fail closed
    const unknownDecimals = await staleLoader.load(UNKNOWN_MINT);
    expect(unknownDecimals.referenceReason).toBe("decimals_unknown");
    expect(unknownDecimals.tiers.every((t) => t.vsReferenceBps === null)).toBe(true);
  });

  it("reports unavailable tiers cleanly without synthesizing when no providers work or mint is USDC", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const fx = fixtureFetch({});

    let failAll = true;
    const flaky = makeProvider("jupiter", async (req) =>
      failAll ? { ok: false, status: "unavailable" } : okQuote("jupiter", req.amount),
    );

    const loader = createDepthLoader({
      providers: makeRegistry([flaky]),
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      log,
    });

    const sameMint = await loader.load(USDC_MINT);
    expect(sameMint.tiers.every((t) => !t.available && t.outRaw === null)).toBe(true);

    const outage = await loader.load(SOL);
    expect(outage.tiers).toHaveLength(4);
    expect(
      outage.tiers.every(
        (t) =>
          !t.available && t.outRaw === null && t.provider === null && t.vsReferenceBps === null,
      ),
    ).toBe(true);

    failAll = false;
    const recovered = await loader.load(SOL);
    expect(recovered.tiers.every((t) => t.available && t.provider === "jupiter")).toBe(true);
  });
});
