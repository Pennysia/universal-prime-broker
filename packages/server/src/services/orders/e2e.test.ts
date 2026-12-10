/**
 * One order end to end through the real app (router, quote and orders modules, the memory
 * store, the settler and receipts), with fakes only at the edges: a provider that quotes and
 * builds the test router's swap, a fake chain that simulates and lands it honestly, a CoinGecko
 * stand-in that prices the fill, and a fake Sender endpoint. The wallet is the testkit's
 * deterministic keypair; nothing touches a network.
 */
import { parseConfig } from "@upb/config/parse";
import { floorAfterSlippage } from "@upb/core/bps";
import { decode } from "@upb/core/contract/codec";
import { BuildTicketSchema, OrderViewSchema } from "@upb/core/contract/order";
import { QuoteBookSchema, quoteQuery } from "@upb/core/contract/quote";
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import { centiBps, priceE18, unixMs } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { firstSignature } from "@upb/solana/rpc/send";
import type { ProviderRegistry } from "@upb/sources/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { jsonPost, TEST_ORIGIN } from "../../http/testing";
import { unwiredCoinGecko } from "../../infra/unwired";
import { MODULES } from "../../modules";
import { createOrdersModule } from "./module";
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
import { fakeChain } from "./testing-chain";
import { asAddress, DELIVERED } from "./testing-world";

const KEYS = testKeypair();
const PEER = { peer: "198.51.100.30" };
const E18 = 10n ** 18n;
/** A valid address standing in for the reference pool. */
const POOL = "11111111111111111111111111111112";

/** Lets the settler's async pass (started by a fake timer) run to the end. */
async function flush(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

async function setup() {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const chain = await fakeChain({
    wallet: asAddress(KEYS.wallet),
    sell: SOL_LEG,
    buy: USDC_LEG,
    amount: AMOUNT,
  });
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
    priceFill: async (input: { fill: { blockTime: number } }) => ({
      reference: {
        price: {
          value: { value: priceE18(150n * E18), base: SOL, quote: USDC },
          source: { id: "geckoterminal" as const, endpoint: "GT pool OHLCV minute" },
          observedAt: unixMs(input.fill.blockTime - 60_000),
          fetchedAt: unixMs(input.fill.blockTime),
        },
        ageUpperS: 60,
        bandCentiBps: centiBps(1_000n),
        evidence: {
          method: "pair_1m" as const,
          pools: [POOL],
          tokenParam: [SOL],
          timeframe: "minute" as const,
          lastCandleStart: unixMs(input.fill.blockTime - 60_000),
          window: {
            from: unixMs(input.fill.blockTime - 240_000),
            to: unixMs(input.fill.blockTime),
          },
          distinctPrices: 3,
          steppedBackFrom: null,
        },
        buyUsd: null,
      },
      unpricedReason: null,
      ownTradeInWindow: false,
    }),
  };
  const senderNode = fakeRpc({
    sendTransaction: ([b64]) => firstSignature(Buffer.from(b64 as string, "base64")),
  });
  const modules = MODULES.map((m) =>
    m.id === "orders" ? createOrdersModule({ fetch: senderNode.fetch }) : m,
  );
  const app = await createApp(
    parseConfig({ NODE_ENV: "test" }),
    {
      clock,
      fetch: senderNode.fetch,
      log: captureLog(),
      random: (n) => new Uint8Array(n).fill(7),
      timers,
    },
    { rpc: chain, coingecko, providers, modules },
  );
  return { app, chain, clock, timers, senderNode };
}

describe("an order end to end (fakes only)", () => {
  it("quotes, builds, is signed by the wallet, submits, settles and has its receipt", async () => {
    const { app, chain, clock, timers, senderNode } = await setup();
    const request: QuoteRequest = {
      sell: SOL,
      buy: USDC,
      amount: AMOUNT,
      slippageBps: 50,
      taker: KEYS.wallet,
    };
    const quoted = await app.fetch(
      new Request(`${TEST_ORIGIN}/api/v1/quote?${quoteQuery(request)}`),
      PEER,
    );
    const book = decode(QuoteBookSchema, await quoted.text());
    if (!book.ok) throw new Error(book.issues.join("; "));
    const offer = book.value.offers[0];
    if (offer === undefined) throw new Error("no offer");

    const built = await app.fetch(
      jsonPost("/api/v1/orders", {
        quoteId: book.value.quoteId,
        offerId: offer.id,
        taker: KEYS.wallet,
      }),
      PEER,
    );
    const ticket = decode(BuildTicketSchema, await built.text());
    if (!ticket.ok) throw new Error(ticket.issues.join("; "));
    expect(ticket.value.terms.minOut.raw).toBe(offer.floor.raw);

    // The wallet signs the exact bytes; it never sends.
    const unsigned = decodeBase64(ticket.value.transaction);
    if (unsigned === null) throw new Error("bad ticket");
    const message = unsigned.subarray(65);
    const signed = Uint8Array.of(1, ...KEYS.sign(message), ...message);
    const path = `/api/v1/orders/${ticket.value.orderId}`;
    const submitted = await app.fetch(
      jsonPost(`${path}/submit`, { signedTransaction: encodeBase64(signed) }),
      PEER,
    );
    const view = decode(OrderViewSchema, await submitted.text());
    expect(view.ok && view.value.state).toBe("submitted");
    expect(chain.sent).toEqual([signed]);
    expect(senderNode.calls.map((c) => c.params[0])).toEqual([encodeBase64(signed)]);

    // The chain confirms it; the settler's next tick lands it and writes the receipt.
    chain.land(signed, unixMs(clock.now()));
    timers.tick(2_000);
    await flush();
    const read = decode(
      OrderViewSchema,
      await (await app.fetch(new Request(`${TEST_ORIGIN}${path}`), PEER)).text(),
    );
    if (!read.ok) throw new Error(read.issues.join("; "));
    expect(read.value).toMatchObject({ state: "landed", failure: null });
    const row = read.value.receipt?.row;
    expect(row?.via).toBe("upb");
    expect(row?.stages).toMatchObject({
      quoted: QUOTED_OUT,
      builtMin: offer.floor.raw,
      simulated: DELIVERED,
      landed: DELIVERED,
    });
    expect(row?.reference?.evidence.method).toBe("pair_1m");
    expect(row?.cost.vsMarketCentiBps).not.toBeNull();
    // Exactly the calls the design budgets, and the ticker has stopped.
    expect(chain.count("simulateTransaction")).toBe(2);
    expect(chain.count("sendTransaction")).toBe(1);
    expect(chain.count("getTransactions")).toBe(1);
    expect(timers.pending()).toBe(0);
    await app.stop();
  });
});
