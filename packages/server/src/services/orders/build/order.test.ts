import { decode } from "@upb/core/contract/codec";
import { BuildTicketSchema } from "@upb/core/contract/order";
import { raw, type UnixMs } from "@upb/core/model/amount";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { deriveAta } from "@upb/solana/tx/ata";
import type { SwapParts } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { PrioritySample, QuotedOffer } from "../../../apis";
import { errorCode, jsonPost, routeHarness } from "../../../http/testing";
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
  SOL_LEG,
  USDC,
  USDC_LEG,
} from "../testing";
import { fakeChain } from "../testing-chain";
import { asAddress } from "../testing-world";
import { buildOrder } from "./order";

const TAKER = testKeypair().wallet;

async function setup(options: { parts?: Partial<SwapParts>; quoted?: boolean } = {}) {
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
  const quoted = options.quoted === false ? null : quotedOffer(clock.now());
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
  const route = buildRoute((body, signal, now) =>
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
      },
      body,
      { signal, now },
    ),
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
});
