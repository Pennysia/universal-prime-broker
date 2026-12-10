/**
 * Keyless live build (UPB_LIVE=1): the real app quotes 0.1 SOL → USDC for a committed
 * stand-in wallet on every keyless provider, then builds the offers in rank order until one
 * gives a ticket: provider rebuild, one batched read, compose with guards and the Sender tip,
 * policy, and one simulation on the public RPC. That confirms the Lighthouse bytes against
 * the deployed program, that guards and tip fit in one packet, and that the simulation returns
 * post-state for every writable account, lookup-table ones included.
 *
 * Never signs and never sends: there is no key, sendTransaction throws, and the fetch refuses
 * the Sender host. CoinGecko is not called (its prices are unknown here, never invented).
 */
import { parseConfig } from "@upb/config/parse";
import { decode } from "@upb/core/contract/codec";
import { BuildTicketSchema, OrderViewSchema } from "@upb/core/contract/order";
import { QuoteBookSchema, quoteQuery } from "@upb/core/contract/quote";
import { decodeBase64, MAX_TRANSACTION_BYTES } from "@upb/core/contract/transaction";
import { mint, raw, unixMs, type Wallet } from "@upb/core/model/amount";
import type { FetchFn, Timers } from "@upb/core/model/runtime";
import { createRpc } from "@upb/solana/rpc/client";
import type { Rpc } from "@upb/solana/types";
import { createProviderRegistry } from "@upb/sources/registry";
import { standInsFor } from "@upb/sources/standins/standins";
import { live } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { jsonPost, TEST_ORIGIN } from "../../http/testing";
import { unwiredCoinGecko } from "../../infra/unwired";
import { MODULES } from "../../modules";
import { createOrdersModule } from "./module";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const PEER = { peer: "198.51.100.40" };
/** Keyless Jupiter allows one call per 2 s on a shared budget. */
const PROVIDER_PACE_MS = 2_100;

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};
const clock = { now: () => unixMs(Date.now()) };

/** The runtime fetch, except the Sender host: nothing is ever sent from this test. */
const noSend: FetchFn = (input, init) => {
  const url = new Request(input, init).url;
  if (url.includes("sender.helius-rpc.com")) throw new Error("live build: Sender was called");
  return globalThis.fetch(input, init);
};

async function liveApp() {
  const config = parseConfig({ NODE_ENV: "test" });
  const log = captureLog();
  const client = createRpc({
    url: config.solana.rpcUrl,
    fetch: noSend,
    clock,
    log,
    timers: realTimers,
    timeoutMs: 15_000,
  });
  const rpc: Rpc = {
    ...client,
    sendTransaction: async () => {
      throw new Error("live build: sendTransaction was called");
    },
  };
  const providers = createProviderRegistry({ jupiter: null }, { clock, timers: realTimers, rpc });
  const coingecko = {
    ...unwiredCoinGecko(clock),
    shopPrices: async (mints: readonly (typeof SOL)[]) => new Map(mints.map((m) => [m, null])),
  };
  const modules = MODULES.map((m) =>
    m.id === "orders" ? createOrdersModule({ fetch: noSend }) : m,
  );
  const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  const app = await createApp(
    config,
    { clock, fetch: noSend, log, random, timers: realTimers },
    { rpc, coingecko, providers, modules },
  );
  return { app, log };
}

describe.skipIf(!live())("orders: keyless live build (never signs)", () => {
  it("builds and simulates a guarded SOL → USDC order for a stand-in", {
    timeout: 120_000,
  }, async () => {
    const taker = standInsFor(SOL)[0] as Wallet | undefined;
    if (taker === undefined) throw new Error("no stand-in for SOL");
    const { app } = await liveApp();
    const request = { sell: SOL, buy: USDC, amount: raw(100_000_000n), slippageBps: 50, taker };
    const quoted = await app.fetch(
      new Request(`${TEST_ORIGIN}/api/v1/quote?${quoteQuery(request)}`),
      PEER,
    );
    const book = decode(QuoteBookSchema, await quoted.text());
    if (!book.ok) throw new Error(`quote: ${book.issues.join("; ")}`);
    expect(book.value.offers.length).toBeGreaterThan(0);

    const outcomes: string[] = [];
    let ticketText: string | null = null;
    for (const offer of book.value.offers) {
      await new Promise<void>((resolve) => realTimers.setTimeout(resolve, PROVIDER_PACE_MS));
      const response = await app.fetch(
        jsonPost("/api/v1/orders", { quoteId: book.value.quoteId, offerId: offer.id, taker }),
        PEER,
      );
      const text = await response.text();
      outcomes.push(`${offer.provider}: ${response.status} ${text.slice(0, 160)}`);
      if (response.status === 200) {
        ticketText = text;
        break;
      }
    }
    expect(ticketText, outcomes.join("\n")).not.toBeNull();
    const ticket = decode(BuildTicketSchema, ticketText ?? "");
    if (!ticket.ok) throw new Error(ticket.issues.join("; "));
    expect(ticket.value.checks.map((c) => c.id)).toHaveLength(10);
    const bytes = decodeBase64(ticket.value.transaction);
    expect(bytes?.length).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
    expect(bytes?.subarray(1, 65).every((b) => b === 0)).toBe(true);
    expect(ticket.value.terms.fees.some((f) => f.kind === "tip")).toBe(true);

    const view = await app.fetch(
      new Request(`${TEST_ORIGIN}/api/v1/orders/${ticket.value.orderId}`),
      PEER,
    );
    const order = decode(OrderViewSchema, await view.text());
    expect(order.ok && order.value.state).toBe("built");
    await app.stop();
  });
});
