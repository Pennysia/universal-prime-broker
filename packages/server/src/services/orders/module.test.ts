/**
 * Wiring tests for createOrdersModule through the real app router: verifies that store-backed
 * context eviction, per-wallet in-flight caps on build and submit, and submit deadline signal
 * forwarding are all active in production wiring.
 */
import { parseConfig } from "@upb/config/parse";
import { floorAfterSlippage } from "@upb/core/bps";
import { decode } from "@upb/core/contract/codec";
import { BuildTicketSchema, OrderViewSchema } from "@upb/core/contract/order";
import { QuoteBookSchema, quoteQuery } from "@upb/core/contract/quote";
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import { base58Encode } from "@upb/core/model/base58";
import type { QuoteRequest } from "@upb/core/model/offer";
import { TICKET_TTL_MS } from "@upb/core/model/order";
import { LIGHTHOUSE_PROGRAM } from "@upb/solana/constants";
import { firstSignature } from "@upb/solana/rpc/send";
import type { ProviderRegistry } from "@upb/sources/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { errorCode, jsonPost, TEST_ORIGIN } from "../../http/testing";
import { unwiredCoinGecko } from "../../infra/unwired";
import { MODULES } from "../../modules";
import { createOrdersModule } from "./module";
import { MAX_IN_FLIGHT_PER_WALLET, ORDER_WRITE_DEADLINE_MS } from "./routes";
import { SETTLE_INTERVAL_MS } from "./settler";
import {
  AMOUNT,
  fakeProvider,
  QUOTED_OUT,
  routerParts,
  SOL,
  SOL_LEG,
  USDC,
  USDC_LEG,
} from "./testing";
import { fakeChain, LAST_VALID_BLOCK_HEIGHT } from "./testing-chain";
import { asAddress, instructionsOfWire } from "./testing-world";

const KEYS = testKeypair();

async function flush(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

async function setup(options: { maxContexts?: number } = {}) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const chain = await fakeChain({
    wallet: asAddress(KEYS.wallet),
    sell: SOL_LEG,
    buy: USDC_LEG,
    amount: AMOUNT,
  });
  let bh = 1;
  chain.getLatestBlockhash = async () => {
    bh += 1;
    return {
      blockhash: base58Encode(new Uint8Array(32).fill(bh)),
      lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT,
      contextSlot: 1n,
    };
  };
  const parts = await routerParts(KEYS.wallet);
  const provider = {
    ...fakeProvider(async () => ({ ok: true, parts })),
    quote: async (request: QuoteRequest) => ({
      ok: true as const,
      quote: {
        provider: "jupiter" as const,
        out: QUOTED_OUT,
        providerMin: floorAfterSlippage(QUOTED_OUT, request.slippageBps),
        route: [{ venue: "Test pool", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
        fees: [],
        providerImpactPct: null,
        quotedAt: clock.now(),
        expiresAt: null,
        routeHash: "route-1",
        payload: { test: true },
      },
    }),
  };
  const providers: ProviderRegistry = {
    list: () => [provider],
    get: (id) => (id === "jupiter" ? provider : null),
    rules: () => provider.rules,
  };
  const coingecko = {
    ...unwiredCoinGecko(clock),
    shopPrices: async (mints: readonly (typeof SOL)[]) => new Map(mints.map((m) => [m, null])),
  };
  const senderNode = fakeRpc({
    sendTransaction: ([b64]) => firstSignature(Buffer.from(b64 as string, "base64")),
  });
  let randSeq = 1;
  const modules = MODULES.map((m) =>
    m.id === "orders" ? createOrdersModule({ fetch: senderNode.fetch, ...options }) : m,
  );
  const app = await createApp(
    parseConfig({ NODE_ENV: "test" }),
    {
      clock,
      fetch: senderNode.fetch,
      log: captureLog(),
      random: (n) => new Uint8Array(n).fill(randSeq++),
      timers,
    },
    { rpc: chain, coingecko, providers, modules },
  );

  let peerIdx = 1;
  const nextPeer = () => ({ peer: `198.51.100.${peerIdx++}` });

  const quote = async () => {
    const req: QuoteRequest = {
      sell: SOL,
      buy: USDC,
      amount: AMOUNT,
      slippageBps: 50,
      taker: KEYS.wallet,
    };
    const res = await app.fetch(
      new Request(`${TEST_ORIGIN}/api/v1/quote?${quoteQuery(req)}`),
      nextPeer(),
    );
    const parsed = decode(QuoteBookSchema, await res.text());
    if (!parsed.ok) throw new Error(parsed.issues.join("; "));
    const offer = parsed.value.offers[0];
    if (offer === undefined) throw new Error("no offer");
    return { quoteId: parsed.value.quoteId, offerId: offer.id };
  };

  const build = async () => {
    const q = await quote();
    const res = await app.fetch(
      jsonPost("/api/v1/orders", { quoteId: q.quoteId, offerId: q.offerId, taker: KEYS.wallet }),
      nextPeer(),
    );
    return res;
  };

  const buildTicket = async () => {
    const res = await build();
    expect(res.status).toBe(200);
    const parsed = decode(BuildTicketSchema, await res.text());
    if (!parsed.ok) throw new Error(parsed.issues.join("; "));
    const unsigned = decodeBase64(parsed.value.transaction);
    if (unsigned === null) throw new Error("bad ticket");
    const message = unsigned.subarray(65);
    const signed = Uint8Array.of(1, ...KEYS.sign(message), ...message);
    return { ticket: parsed.value, signed };
  };

  const submit = (orderId: string, signed: Uint8Array) =>
    app.fetch(
      jsonPost(`/api/v1/orders/${orderId}/submit`, { signedTransaction: encodeBase64(signed) }),
      nextPeer(),
    );

  const read = async (orderId: string) => {
    const res = await app.fetch(new Request(`${TEST_ORIGIN}/api/v1/orders/${orderId}`), nextPeer());
    const parsed = decode(OrderViewSchema, await res.text());
    if (!parsed.ok) throw new Error(parsed.issues.join("; "));
    return parsed.value;
  };

  return { app, chain, clock, timers, senderNode, build, buildTicket, submit, read };
}

describe("createOrdersModule production wiring", () => {
  it("forwards router deadline abort signal to submitOrder so timed-out submits never broadcast", async () => {
    const s = await setup();
    const { ticket, signed } = await s.buildTicket();
    const origSim = s.chain.simulateTransaction.bind(s.chain);
    let releaseSim!: () => void;
    const simStarted = new Promise<void>((resolve) => {
      s.chain.simulateTransaction = async (wire, requested) => {
        const result = await origSim(wire, requested);
        resolve();
        await new Promise<void>((done) => {
          releaseSim = done;
        });
        return result;
      };
    });

    const pending = s.submit(ticket.orderId, signed);
    await simStarted;
    s.timers.tick(ORDER_WRITE_DEADLINE_MS);
    const response = await pending;
    expect(response.status).toBe(504);
    expect(await errorCode(response)).toBe("deadline_exceeded");

    // Even after simulation resolves, submitOrder must see signal.aborted and skip broadcast.
    releaseSim();
    await flush();
    expect(s.chain.count("sendTransaction")).toBe(0);
    expect(s.senderNode.calls).toEqual([]);
    expect(await s.read(ticket.orderId)).toMatchObject({
      state: "failed",
      failure: "refused_before_send",
    });
    await s.app.stop();
  });

  it("enforces MAX_IN_FLIGHT_PER_WALLET on both submit and build through the module", async () => {
    const s = await setup();
    const built = [];
    for (let i = 0; i <= MAX_IN_FLIGHT_PER_WALLET; i += 1) {
      built.push(await s.buildTicket());
    }
    for (let i = 0; i < MAX_IN_FLIGHT_PER_WALLET; i += 1) {
      const entry = built[i];
      if (entry === undefined) throw new Error("missing");
      expect((await s.submit(entry.ticket.orderId, entry.signed)).status).toBe(200);
    }
    const fourth = built[MAX_IN_FLIGHT_PER_WALLET];
    if (fourth === undefined) throw new Error("missing");
    const blockedSubmit = await s.submit(fourth.ticket.orderId, fourth.signed);
    expect(blockedSubmit.status).toBe(429);
    expect(await errorCode(blockedSubmit)).toBe("rate_limited");

    const blockedBuild = await s.build();
    expect(blockedBuild.status).toBe(429);
    expect(await errorCode(blockedBuild)).toBe("rate_limited");
    await s.app.stop();
  });

  it("wires ctx.stores.orders into createContextBook so expired contexts are evicted ahead of in-flight orders", async () => {
    const s = await setup({ maxContexts: 2 });
    const first = await s.buildTicket();
    expect((await s.submit(first.ticket.orderId, first.signed)).status).toBe(200);

    // Build a second ticket and let it expire while the first remains in flight.
    await s.buildTicket();
    s.clock.advance(TICKET_TTL_MS);

    // Building a third order exceeds maxContexts=2; store-aware eviction drops the expired
    // second order's context rather than FIFO-evicting the in-flight first order.
    await s.buildTicket();

    const sig = firstSignature(first.signed);
    const guardIdx = instructionsOfWire(first.signed).findIndex(
      (ix) => ix.programAddress === LIGHTHOUSE_PROGRAM,
    );
    expect(guardIdx).toBeGreaterThan(0);
    s.chain.statuses.set(sig, {
      slot: 360_000_000n,
      confirmations: null,
      failed: true,
      err: {
        instructionIndex: guardIdx,
        custom: 6001,
        raw: JSON.stringify({ InstructionError: [guardIdx, { Custom: 6001 }] }),
      },
      confirmationStatus: "confirmed",
    });
    s.timers.tick(SETTLE_INTERVAL_MS);
    await flush();
    expect(await s.read(first.ticket.orderId)).toMatchObject({
      state: "failed",
      failure: "min_not_met",
    });
    await s.app.stop();
  });

  it("routes /orders/bundle/submit, /orders/limit/submit, and /orders/limit ahead of :id routes", async () => {
    const s = await setup();
    const bundleRes = await s.app.fetch(
      jsonPost("/api/v1/orders/bundle/submit", {}, { origin: TEST_ORIGIN }),
      { peer: "198.51.100.91" },
    );
    expect(bundleRes.status).toBe(400);
    const bundleBody = (await bundleRes.json()) as { error?: { detail?: { issue?: string } } };
    expect(bundleBody.error?.detail?.issue).toContain("orders");

    const limitSubmitRes = await s.app.fetch(
      jsonPost("/api/v1/orders/limit/submit", {}, { origin: TEST_ORIGIN }),
      { peer: "198.51.100.92" },
    );
    expect(limitSubmitRes.status).toBe(400);
    const limitSubmitBody = (await limitSubmitRes.json()) as {
      error?: { detail?: { issue?: string } };
    };
    expect(limitSubmitBody.error?.detail?.issue).toContain("ticketId");

    const limitListRes = await s.app.fetch(new Request(`${TEST_ORIGIN}/api/v1/orders/limit`), {
      peer: "198.51.100.93",
    });
    expect(limitListRes.status).toBe(400);
    await s.app.stop();
  });
});
