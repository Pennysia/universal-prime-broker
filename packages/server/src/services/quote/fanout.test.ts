import { type Mint, raw, unixMs, type Wallet } from "@upb/core/model/amount";
import type { ProviderId, QuoteRequest } from "@upb/core/model/offer";
import type { Provider, ProviderContext, ProviderQuote, QuoteResult } from "@upb/sources/types";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { fanOut, HARD_DEADLINE_MS, SOFT_DEADLINE_MS } from "./fanout";

const SOL = "So11111111111111111111111111111111111111112" as Mint;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Mint;
const TAKER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" as Wallet;

const REQUEST: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(1_000_000_000n),
  slippageBps: 50,
  taker: null,
};

function quoteOf(id: ProviderId, out: bigint, patch: Partial<ProviderQuote> = {}): ProviderQuote {
  return {
    provider: id,
    out: raw(out),
    providerMin: raw((out * 995n) / 1000n),
    route: [{ venue: "Pool", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
    fees: [],
    providerImpactPct: null,
    quotedAt: unixMs(Date.UTC(2026, 11, 10, 12)),
    expiresAt: null,
    routeHash: `${id}-route`,
    payload: { secret: "provider payload" },
    ...patch,
  };
}

type Answer = (request: QuoteRequest, ctx: ProviderContext) => Promise<QuoteResult>;

function provider(
  id: ProviderId,
  answer: Answer,
  needsWallet = false,
): Provider & {
  signals: AbortSignal[];
} {
  const signals: AbortSignal[] = [];
  return {
    id,
    kind: "aggregator",
    needsKey: false,
    needsWallet,
    rules: [],
    signals,
    quote: (request, ctx) => {
      signals.push(ctx.signal);
      return answer(request, ctx);
    },
    build: async () => ({ ok: false, status: "unavailable" }),
  };
}

function setup() {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const deps = {
    fetch: (() => Promise.reject(new Error("no network"))) as typeof fetch,
    clock,
    log,
    timers,
  };
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  /** Resolves on virtual time, or rejects when the provider's signal aborts. */
  const after =
    (ms: number, result: () => QuoteResult): Answer =>
    (_request, ctx) =>
      new Promise((resolve, reject) => {
        const handle = timers.setTimeout(() => resolve(result()), ms);
        ctx.signal.addEventListener("abort", () => {
          timers.clearTimeout(handle);
          reject(new Error("aborted"));
        });
      });
  const never: Answer = (_request, ctx) =>
    new Promise((_resolve, reject) => {
      ctx.signal.addEventListener("abort", () => reject(new Error("aborted")));
    });
  return { clock, timers, log, deps, flush, after, never };
}

const ok = (id: ProviderId, out: bigint): QuoteResult => ({ ok: true, quote: quoteOf(id, out) });

describe("fanOut", () => {
  it("returns at once when every provider has answered", async () => {
    const { deps } = setup();
    const result = await fanOut(
      [
        provider("jupiter", async () => ok("jupiter", 150_000_000n)),
        provider("raptor", async () => ({ ok: false, status: "no_route" })),
      ],
      REQUEST,
      deps,
      new AbortController().signal,
    );
    expect(result.quotes.map((q) => q.provider)).toEqual(["jupiter"]);
    expect(result.outcomes).toEqual([
      { provider: "jupiter", status: "ok", ms: 0 },
      { provider: "raptor", status: "no_route", ms: 0 },
    ]);
  });

  it("cuts a slow provider at the soft deadline once a quote is in, and aborts it", async () => {
    const { deps, timers, flush, after } = setup();
    const slow = provider(
      "raydium",
      after(SOFT_DEADLINE_MS + 300, () => ok("raydium", 151_000_000n)),
    );
    const pending = fanOut(
      [provider("jupiter", async () => ok("jupiter", 150_000_000n)), slow],
      REQUEST,
      deps,
      new AbortController().signal,
    );
    await flush();
    timers.tick(SOFT_DEADLINE_MS);
    const result = await pending;
    expect(result.outcomes).toEqual([
      { provider: "jupiter", status: "ok", ms: 0 },
      { provider: "raydium", status: "timeout", ms: SOFT_DEADLINE_MS },
    ]);
    expect(slow.signals[0]?.aborted).toBe(true);
  });

  it("waits past the soft deadline for the first quote when none is in", async () => {
    const { deps, timers, flush, after } = setup();
    const firstAt = SOFT_DEADLINE_MS + 200;
    const pending = fanOut(
      [
        provider(
          "jupiter",
          after(firstAt, () => ok("jupiter", 150_000_000n)),
        ),
        provider(
          "raydium",
          after(firstAt + 300, () => ok("raydium", 151_000_000n)),
        ),
      ],
      REQUEST,
      deps,
      new AbortController().signal,
    );
    await flush();
    timers.tick(firstAt);
    const result = await pending;
    expect(result.outcomes).toEqual([
      { provider: "jupiter", status: "ok", ms: firstAt },
      { provider: "raydium", status: "timeout", ms: firstAt },
    ]);
  });

  it("gives up at the hard deadline", async () => {
    const { deps, timers, flush, never } = setup();
    const hung = provider("jupiter", never);
    const pending = fanOut([hung], REQUEST, deps, new AbortController().signal);
    await flush();
    timers.tick(HARD_DEADLINE_MS - 1);
    await flush();
    timers.tick(1);
    const result = await pending;
    expect(result.quotes).toEqual([]);
    expect(result.outcomes).toEqual([
      { provider: "jupiter", status: "timeout", ms: HARD_DEADLINE_MS },
    ]);
    expect(hung.signals[0]?.aborted).toBe(true);
  });

  it("never throws: a provider that throws or rejects is unavailable", async () => {
    const { deps, log } = setup();
    const result = await fanOut(
      [
        provider("jupiter", () => {
          throw new TypeError("sync bug");
        }),
        provider("raptor", async () => {
          throw new Error("socket hang up");
        }),
        provider("raydium", async () => ok("raydium", 1n)),
      ],
      REQUEST,
      deps,
      new AbortController().signal,
    );
    expect(result.outcomes.map((o) => o.status)).toEqual(["unavailable", "unavailable", "ok"]);
    expect(log.events("warn")).toEqual(["quote.provider_threw", "quote.provider_threw"]);
  });

  it("does not ask a provider that needs a wallet when there is none", async () => {
    const { deps } = setup();
    const walletOnly = provider("raptor", async () => ok("raptor", 2n), true);
    const without = await fanOut([walletOnly], REQUEST, deps, new AbortController().signal);
    expect(without.outcomes).toEqual([{ provider: "raptor", status: "needs_wallet", ms: null }]);
    expect(walletOnly.signals).toHaveLength(0);
    const withTaker = await fanOut(
      [walletOnly],
      { ...REQUEST, taker: TAKER },
      deps,
      new AbortController().signal,
    );
    expect(withTaker.outcomes[0]?.status).toBe("ok");
  });

  it("refuses quotes whose shape is wrong", async () => {
    const { deps } = setup();
    const bad: [ProviderId, Partial<ProviderQuote>][] = [
      ["jupiter", { provider: "raptor" }],
      ["raptor", { out: raw(0n) }],
      ["raydium", { providerMin: raw(200n) }],
      ["zerox", { route: [{ venue: "Pool", inMint: USDC, outMint: SOL, shareBps: 10_000 }] }],
    ];
    const result = await fanOut(
      bad.map(([id, patch]) =>
        provider(id, async () => ({ ok: true, quote: quoteOf(id, 100n, patch) })),
      ),
      REQUEST,
      deps,
      new AbortController().signal,
    );
    expect(result.quotes).toEqual([]);
    expect(result.outcomes.map((o) => o.status)).toEqual([
      "invalid_response",
      "invalid_response",
      "invalid_response",
      "invalid_response",
    ]);
  });

  it("stops when the request is aborted", async () => {
    const { deps, flush, never } = setup();
    const controller = new AbortController();
    const hung = provider("jupiter", never);
    const pending = fanOut([hung], REQUEST, deps, controller.signal);
    await flush();
    controller.abort();
    const result = await pending;
    expect(result.outcomes[0]?.status).toBe("timeout");
    expect(hung.signals[0]?.aborted).toBe(true);
  });

  it("answers with no outcomes when no provider is enabled", async () => {
    const { deps } = setup();
    expect(await fanOut([], REQUEST, deps, new AbortController().signal)).toEqual({
      quotes: [],
      outcomes: [],
    });
  });

  it("skips providers listed in pausedSources without calling upstream", async () => {
    const { deps } = setup();
    const jup = provider("jupiter", async () => ok("jupiter", 100n));
    const ray = provider("raydium", async () => ok("raydium", 99n));
    const result = await fanOut(
      [jup, ray],
      REQUEST,
      { ...deps, pausedSources: new Set(["jupiter"]) },
      new AbortController().signal,
    );
    expect(jup.signals).toHaveLength(0);
    expect(ray.signals).toHaveLength(1);
    expect(result.quotes.map((q) => q.provider)).toEqual(["raydium"]);
    expect(result.outcomes.map((o) => o.provider)).toEqual(["raydium"]);
  });
});
