import { parseConfig } from "@upb/config/parse";
import { decode } from "@upb/core/contract/codec";
import { BuildTicketSchema } from "@upb/core/contract/order";
import { priceE18, raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { deriveAta } from "@upb/solana/tx/ata";
import type { ProtocolFeeTransfer, SwapParts } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { PrioritySample, QuotedOffer } from "../../../apis";
import { errorCode, jsonPost, routeHarness } from "../../../http/testing";
import { WalletDailyTracker } from "../../../infra/ops/controls";
import {
  createRuntimeAdminConfig,
  type RuntimeAdminConfig,
} from "../../../infra/ops/runtime-config";
import { createContextBook } from "../context";
import { buildRoute } from "../routes";
import { createMemoryOrderStore } from "../store";
import {
  AMOUNT,
  FLOOR,
  fakeProvider,
  OFFER_ID,
  QUOTE_ID,
  quotedOffer,
  routerParts,
  SOL,
  SOL_LEG,
  USDC,
  USDC_LEG,
} from "../testing";
import { fakeChain } from "../testing-chain";
import { asAddress } from "../testing-world";
import { buildOrder, enforceProtocolFeeCap, estimateOrderUsd } from "./order";

const TAKER = testKeypair().wallet;

async function setup(
  options: {
    parts?: Partial<SwapParts>;
    quoted?: boolean;
    runtimeConfig?: RuntimeAdminConfig;
    walletTracker?: WalletDailyTracker;
    sellUsdPrice?: bigint;
    gasless?: boolean;
  } = {},
) {
  const clock = fixedClock();
  const log = captureLog();
  const chain = await fakeChain({
    wallet: asAddress(TAKER),
    sell: SOL_LEG,
    buy: USDC_LEG,
    amount: AMOUNT,
  });
  const parts = await routerParts(TAKER, SOL_LEG, USDC_LEG, options.parts);
  const provider = fakeProvider(async () => ({ ok: true, parts }));
  const samples: PrioritySample[] = [];
  const loads: [string, string, UnixMs][] = [];
  const baseQuoted = options.quoted === false ? null : quotedOffer(clock.now());
  const quoted: QuotedOffer | null =
    baseQuoted === null || options.sellUsdPrice === undefined
      ? baseQuoted
      : {
          ...baseQuoted,
          book: {
            ...baseQuoted.book,
            reference: {
              ...baseQuoted.book.reference,
              sell: {
                value: { value: priceE18(options.sellUsdPrice), base: SOL, quote: "usd" },
                source: { id: "coingecko", endpoint: "simple/price" },
                observedAt: clock.now(),
                fetchedAt: clock.now(),
              },
            },
          },
        };
  const quote = {
    loadQuotedOffer: (quoteId: string, offerId: string, now: UnixMs): QuotedOffer | null => {
      loads.push([quoteId, offerId, now]);
      return quoteId === QUOTE_ID && offerId === OFFER_ID ? quoted : null;
    },
    recordPrioritySample: (sample: PrioritySample) => {
      samples.push(sample);
    },
  };
  const store = createMemoryOrderStore({ clock });
  const route = buildRoute(
    (body, signal, now) =>
      buildOrder(
        {
          quote: () => quote,
          providers: { get: (id) => (id === "jupiter" ? provider : null) },
          rpc: chain,
          fetch: async () => {
            throw new Error("no network in tests");
          },
          clock,
          log,
          random: (n) => new Uint8Array(n).fill(5),
          senderOn: true,
          rent: (size) => chain.getMinimumBalanceForRentExemption(size),
          store,
          contexts: createContextBook({ clock }),
          ...(options.runtimeConfig === undefined ? {} : { runtimeConfig: options.runtimeConfig }),
          ...(options.walletTracker === undefined ? {} : { walletTracker: options.walletTracker }),
        },
        body,
        { signal, now, ...(options.gasless === undefined ? {} : { gasless: options.gasless }) },
      ),
    options.runtimeConfig === undefined
      ? undefined
      : { isOrdersPaused: () => options.runtimeConfig?.getRules().ordersPaused === true },
  );
  const app = routeHarness(route, { clock, log, timers: fakeTimers(clock) });
  return { app, chain, clock, samples, loads, store, provider, route, log };
}

const body = { quoteId: QUOTE_ID, offerId: OFFER_ID, taker: TAKER };
const post = (b: unknown = body) => jsonPost("/api/v1/orders", b);

describe("POST /api/v1/orders", () => {
  it("answers a ticket for the quoted offer and stores the order", async () => {
    const { app, store, loads, clock, provider } = await setup();
    const response = await app.fetch(post());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const ticket = decode(BuildTicketSchema, await response.text());
    expect(ticket.ok).toBe(true);
    if (!ticket.ok) return;
    expect(ticket.value.terms.minOut).toEqual({ mint: USDC, raw: FLOOR });
    expect(store.get(ticket.value.orderId)?.state).toBe("built");
    expect(loads).toEqual([[QUOTE_ID, OFFER_ID, clock.now()]]);
    expect(provider.builds.map((b) => b.taker)).toEqual([TAKER]);
  });

  it("records the measured compute price with the quote service", async () => {
    const { app, samples, clock } = await setup();
    await app.fetch(post());
    expect(samples).toEqual([{ microLamportsPerCu: 20_000n, at: clock.now() }]);
  });

  it("declares 10 per client per minute, concurrency 4 and an 8 s deadline", async () => {
    const { route } = await setup();
    expect(route.limit?.perClient.perMinute).toBe(10);
    expect(route.limit?.global?.concurrency).toBe(4);
    expect(route.deadlineMs).toBe(8_000);
    expect(route.access).toBe("public");
  });

  it("answers quote_expired for a gone quote, without touching the chain", async () => {
    const { app, chain } = await setup({ quoted: false });
    const response = await app.fetch(post());
    expect(response.status).toBe(409);
    expect(await errorCode(response)).toBe("quote_expired");
    expect(chain.calls).toEqual([]);
  });

  it("answers offer_unavailable when the rebuilt minimum is below the floor", async () => {
    const { app, chain, store } = await setup({ parts: { providerMin: raw(FLOOR - 1n) } });
    const response = await app.fetch(post());
    expect(response.status).toBe(409);
    expect(await errorCode(response)).toBe("offer_unavailable");
    expect(chain.calls).toEqual([]);
    expect(store.inFlight()).toEqual([]);
  });

  it("refuses an off-curve taker before loading the quote", async () => {
    const { app, loads } = await setup();
    const pda = await deriveAta(asAddress(TAKER), USDC, TOKEN_PROGRAM);
    const response = await app.fetch(post({ ...body, taker: pda }));
    expect(response.status).toBe(400);
    expect(loads).toEqual([]);
  });

  it("answers the security core's refusal code, never a ticket", async () => {
    const { app, chain } = await setup();
    const honest = chain.simulate;
    chain.simulate = (wire, requested) => ({ ...honest(wire, requested), unitsConsumed: null });
    const response = await app.fetch(post());
    expect(response.status).toBe(503);
    expect(await errorCode(response)).toBe("simulation_unavailable");
  });

  it("enforces live RuntimeAdminConfig pause, source, slippage, USD caps, and gasless rules", async () => {
    const runtimeConfig = createRuntimeAdminConfig(parseConfig({}), { persistPath: null });
    const walletTracker = new WalletDailyTracker();
    // 1 SOL @ $150 USD
    const { app, clock } = await setup({
      runtimeConfig,
      walletTracker,
      sellUsdPrice: 150n * 10n ** 18n,
    });

    // Kill switch pauses builds immediately
    runtimeConfig.setOrdersPaused(true, "ops", clock.now());
    const pausedRes = await app.fetch(post());
    expect(pausedRes.status).toBe(503);
    expect(await errorCode(pausedRes)).toBe("unavailable");

    // Resume and pause jupiter source
    runtimeConfig.setOrdersPaused(false, "ops", clock.now());
    runtimeConfig.toggleSource("jupiter", true, "spot", "ops", clock.now());
    const sourceRes = await app.fetch(post());
    expect(sourceRes.status).toBe(422);
    expect(await errorCode(sourceRes)).toBe("policy_refused");

    // Resume jupiter and tighten maxSlippageBps below quote's 50 bps
    runtimeConfig.toggleSource("jupiter", false, "spot", "ops", clock.now());
    runtimeConfig.patch({ maxSlippageBps: 25 }, "ops", clock.now());
    const slipRes = await app.fetch(post());
    expect(slipRes.status).toBe(422);
    expect(await errorCode(slipRes)).toBe("policy_refused");

    // Restore slippage and tighten maxOrderUsd below $150
    runtimeConfig.patch({ maxSlippageBps: 1000, maxOrderUsd: 100 }, "ops", clock.now());
    const capRes = await app.fetch(post());
    expect(capRes.status).toBe(422);
    expect(await errorCode(capRes)).toBe("policy_refused");

    // Raise per-order cap and set walletDailyUsd = $200: 1st order ($150) passes, 2nd ($300) refused
    runtimeConfig.patch({ maxOrderUsd: 500, walletDailyUsd: 200 }, "ops", clock.now());
    const dailySetup = await setup({
      runtimeConfig,
      walletTracker,
      sellUsdPrice: 150n * 10n ** 18n,
    });
    expect((await dailySetup.app.fetch(post())).status).toBe(200);
    const dailyRes = await dailySetup.app.fetch(post());
    expect(dailyRes.status).toBe(422);
    expect(await errorCode(dailyRes)).toBe("policy_refused");

    // Gasless disabled fails closed when gasless execution is requested
    const gaslessSetup = await setup({ runtimeConfig, gasless: true });
    const gaslessRes = await gaslessSetup.app.fetch(post());
    expect(gaslessRes.status).toBe(422);
    expect(await errorCode(gaslessRes)).toBe("policy_refused");
  });

  it("enforces live maxProtocolFeeBps <= 100 on protocol fee transfers", () => {
    const fee: ProtocolFeeTransfer = {
      kind: "input_sol",
      destination: asAddress(TAKER),
      amount: raw(5_000_000n), // 50 bps of 1 SOL (1e9)
    };
    expect(() => enforceProtocolFeeCap(fee, 1_000_000_000n, 100_000_000n, 100)).not.toThrow();
    expect(() => enforceProtocolFeeCap(fee, 1_000_000_000n, 100_000_000n, 50)).not.toThrow();
    expect(() => enforceProtocolFeeCap(fee, 1_000_000_000n, 100_000_000n, 49)).toThrow(ApiError);
    expect(() => enforceProtocolFeeCap(fee, 1_000_000_000n, 100_000_000n, 0)).toThrow(ApiError);
    // Hard ceiling 100 bps even if caller passed > 100
    const overCeiling: ProtocolFeeTransfer = { ...fee, amount: raw(11_000_000n) }; // 110 bps
    expect(() => enforceProtocolFeeCap(overCeiling, 1_000_000_000n, 100_000_000n, 500)).toThrow(
      ApiError,
    );
  });

  it("estimates USD notional within MAX_AGE_MS.shopDisplay and fails closed once stale", () => {
    const now = unixMs(1_797_000_000_000);
    const makeRef = (ageMs: number) => ({
      value: { value: priceE18(100n * 10n ** 18n), base: SOL, quote: "usd" as const },
      source: { id: "coingecko" as const, endpoint: "CG simple token_price" },
      observedAt: unixMs(now - ageMs),
      fetchedAt: now,
    });
    const base = quotedOffer(now);
    const fresh90s: QuotedOffer = {
      ...base,
      book: {
        ...base.book,
        reference: { sell: makeRef(90_000), buy: null, marketOut: null },
      },
    };
    expect(estimateOrderUsd(fresh90s, now)).toBe(100);
    const stale6m: QuotedOffer = {
      ...base,
      book: {
        ...base.book,
        reference: { sell: makeRef(MAX_AGE_MS.shopDisplay + 1), buy: null, marketOut: null },
      },
    };
    expect(estimateOrderUsd(stale6m, now)).toBeNull();
  });
});
