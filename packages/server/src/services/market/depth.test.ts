import { mint, type Raw, raw, unixMs } from "@upb/core/model/amount";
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

const SOL = mint("So11111111111111111111111111111111111111112");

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
      quotedAt: unixMs(1_700_000_000_000),
      expiresAt: null,
      routeHash: "h",
      payload: null,
    },
  };
}

describe("computeImpactBps", () => {
  it("computes exact bigint price impact in basis points", () => {
    // Baseline: 100 USDC -> 1_000 tokens (10/USDC)
    // Large: 10_000 USDC -> 98_500 tokens (9.85/USDC) => 1.50% = 150 bps
    expect(
      computeImpactBps(
        { amountIn: 100_000_000n, out: 1_000n },
        { amountIn: 10_000_000_000n, out: 98_500n },
      ),
    ).toBe(150);
    // Same rate => 0 bps
    expect(
      computeImpactBps(
        { amountIn: 100_000_000n, out: 1_000n },
        { amountIn: 100_000_000n, out: 1_000n },
      ),
    ).toBe(0);
    // Zero output fails closed
    expect(
      computeImpactBps({ amountIn: 100_000_000n, out: 0n }, { amountIn: 1_000_000_000n, out: 10n }),
    ).toBeNull();
  });
});

describe("createDepthLoader", () => {
  it("quotes all four USDC tiers across enabled providers, picks best output, and computes impact", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const fx = fixtureFetch({});

    const seenAmounts: bigint[] = [];
    const jupiter = makeProvider("jupiter", async (req) => {
      seenAmounts.push(req.amount);
      if (req.amount === 100_000_000n) return okQuote("jupiter", raw(1_000_000_000n)); // 10/USDC
      if (req.amount === 1_000_000_000n) return okQuote("jupiter", raw(9_950_000_000n)); // 50 bps
      if (req.amount === 10_000_000_000n) return okQuote("jupiter", raw(98_000_000_000n)); // 200 bps
      return { ok: false, status: "no_route" }; // $50k unavailable on jupiter
    });
    const raydium = makeProvider("raydium", async (req) => {
      if (req.amount === 1_000_000_000n) return okQuote("raydium", raw(9_980_000_000n)); // beats jupiter: 20 bps
      if (req.amount === 50_000_000_000n) return { ok: false, status: "no_route" };
      return { ok: false, status: "no_route" };
    });
    // Wallet-required provider must be skipped cleanly.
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
    expect(result.tiers).toEqual([
      { sizeUsd: 100, outRaw: "1000000000", impactBps: 0, provider: "jupiter", available: true },
      { sizeUsd: 1_000, outRaw: "9980000000", impactBps: 20, provider: "raydium", available: true },
      {
        sizeUsd: 10_000,
        outRaw: "98000000000",
        impactBps: 200,
        provider: "jupiter",
        available: true,
      },
      { sizeUsd: 50_000, outRaw: null, impactBps: null, provider: null, available: false },
    ]);

    // SWR fresh hit avoids re-quoting providers.
    clock.advance(DEPTH_FRESH_MS - 1);
    await loader.load(SOL);
    expect(seenAmounts).toHaveLength(4);
  });

  it("reports unavailable tiers cleanly without synthesizing when no providers work or mint is USDC", async () => {
    const clock = fixedClock();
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

    // Target === USDC returns all tiers unavailable without calling providers.
    const sameMint = await loader.load(USDC_MINT);
    expect(sameMint.tiers.every((t) => !t.available && t.outRaw === null)).toBe(true);

    // Outage returns all unavailable and is NOT cached so recovery works immediately.
    const outage = await loader.load(SOL);
    expect(outage.tiers).toHaveLength(4);
    expect(
      outage.tiers.every((t) => !t.available && t.outRaw === null && t.provider === null),
    ).toBe(true);

    failAll = false;
    const recovered = await loader.load(SOL);
    expect(recovered.tiers.every((t) => t.available && t.provider === "jupiter")).toBe(true);
  });
});
