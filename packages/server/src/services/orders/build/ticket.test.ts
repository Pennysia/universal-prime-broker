import { decode, encode } from "@upb/core/contract/codec";
import { BuildTicketSchema } from "@upb/core/contract/order";
import { decodeBase64 } from "@upb/core/contract/transaction";
import { type Price, priceE18, raw, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Observed } from "@upb/core/model/observed";
import { TICKET_TTL_MS } from "@upb/core/model/order";
import type { SwapParts } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { createContextBook } from "../context";
import { newOrderId } from "../request";
import { createMemoryOrderStore } from "../store";
import {
  AMOUNT,
  FLOOR,
  QUOTED_OUT,
  quotedOffer,
  ROUTER_RULE,
  routerParts,
  SOL,
  SOL_LEG,
  USDC,
  USDC_LEG,
} from "../testing";
import { fakeChain } from "../testing-chain";
import { asAddress, DELIVERED } from "../testing-world";
import { prepare } from "./pipeline";
import { issueTicket, quoteMarket } from "./ticket";

const TAKER = testKeypair().wallet;

async function setup(delivered?: bigint, patch: Partial<SwapParts> = {}) {
  const clock = fixedClock();
  const chain = await fakeChain({
    wallet: asAddress(TAKER),
    sell: SOL_LEG,
    buy: USDC_LEG,
    amount: AMOUNT,
    ...(delivered === undefined ? {} : { delivered }),
  });
  const parts = await routerParts(TAKER, SOL_LEG, USDC_LEG, patch);
  const prepared = await prepare(
    {
      rpc: chain,
      clock,
      random: (n) => new Uint8Array(n).fill(1),
      senderOn: true,
      rent: (size) => chain.getMinimumBalanceForRentExemption(size),
    },
    {
      taker: TAKER,
      sell: SOL_LEG,
      buy: USDC_LEG,
      amount: AMOUNT,
      floor: FLOOR,
      parts,
      rules: [ROUTER_RULE],
    },
  );
  const store = createMemoryOrderStore({ clock });
  const contexts = createContextBook({ clock });
  const deps = { store, contexts, clock, random: (n: number) => new Uint8Array(n).fill(0xab) };
  return { chain, clock, prepared, store, contexts, deps };
}

describe("issueTicket", () => {
  it("issues a ticket the contract accepts, with the exact unsigned bytes", async () => {
    const { prepared, deps } = await setup();
    const { ticket } = issueTicket(deps, {
      prepared,
      quoted: quotedOffer(deps.clock.now()),
      taker: TAKER,
    });
    const wire = decode(BuildTicketSchema, encode(BuildTicketSchema, ticket));
    expect(wire).toEqual({ ok: true, value: ticket });
    const bytes = decodeBase64(ticket.transaction);
    expect(bytes?.subarray(1, 65).every((b) => b === 0)).toBe(true);
    expect(bytes?.subarray(65)).toEqual(prepared.message);
    expect(ticket.orderId).toMatch(/^o_[A-Za-z0-9_-]{22}$/);
    expect(ticket.terms.minOut).toEqual({ mint: USDC, raw: FLOOR });
    expect(ticket.terms.expectedOut).toEqual({ mint: USDC, raw: DELIVERED });
    expect(ticket.terms.sell).toEqual({ mint: SOL, raw: AMOUNT });
    expect(ticket.lastValidBlockHeight).toBe(prepared.blockhash.lastValidBlockHeight);
  });

  it("shows the simulated delivery as Expected, not the provider's own claim", async () => {
    // A provider rebuild that claims 10x the route while its minimum stays at the floor.
    const { prepared, deps } = await setup(undefined, { quotedOut: raw(QUOTED_OUT * 10n) });
    const { ticket, order } = issueTicket(deps, {
      prepared,
      quoted: quotedOffer(deps.clock.now()),
      taker: TAKER,
    });
    expect(ticket.terms.expectedOut).toEqual({ mint: USDC, raw: DELIVERED });
    expect(order.terms.expectedOut.raw).toBe(order.stages.simulated);
    expect(ticket.terms.expectedOut.raw).not.toBe(QUOTED_OUT * 10n);
  });

  it("expires 45 s after the blockhash was fetched, not after issuing", async () => {
    const { prepared, deps, clock } = await setup();
    clock.advance(3_000);
    const { ticket, order } = issueTicket(deps, {
      prepared,
      quoted: quotedOffer(clock.now()),
      taker: TAKER,
    });
    expect(ticket.expiresAt).toBe(prepared.blockhashAt + TICKET_TTL_MS);
    expect(order.expiresAt).toBe(ticket.expiresAt);
    expect(order.createdAt).toBe(clock.now());
  });

  it("lists every check in order and states the exact fees", async () => {
    const { prepared, deps } = await setup();
    const { ticket } = issueTicket(deps, {
      prepared,
      quoted: quotedOffer(deps.clock.now()),
      taker: TAKER,
    });
    expect(ticket.checks.map((c) => c.id)).toEqual([
      "built_by_us",
      "grammar",
      "swap_allowed",
      "output_guard",
      "input_guard",
      "simulated_delivery",
      "delivery_in_guard",
      "no_approvals",
      "other_accounts_unchanged",
      "sol_spend",
    ]);
    expect(ticket.terms.fees.map((f) => [f.kind, f.amount.raw, f.basis])).toEqual([
      ["base", 5_000n, "exact"],
      ["priority", prepared.info.values.priority, "exact"],
      ["tip", 5_000n, "exact"],
      ["account_rent", 2_039_280n, "exact"],
    ]);
  });

  it("stores the order built, with its stages and its build context", async () => {
    const { prepared, deps, store, contexts } = await setup();
    const { order } = issueTicket(deps, {
      prepared,
      quoted: quotedOffer(deps.clock.now()),
      taker: TAKER,
    });
    expect(store.get(order.id)).toEqual(order);
    expect(order).toMatchObject({ state: "built", signature: null, taker: TAKER });
    expect(order.stages).toEqual({
      quoteMarket: null,
      quoted: QUOTED_OUT,
      builtMin: FLOOR,
      simulated: DELIVERED,
    });
    const context = contexts.get(order.id);
    expect(context?.writable).toEqual(prepared.info.writable);
    expect(context?.programs).toHaveLength(prepared.composed.instructions.length);
  });

  it("stores nothing when the effects refuse (delivery below the floor)", async () => {
    // The guard would stop this on chain; the build's own effects check refuses it first.
    const { prepared, deps, store } = await setup(FLOOR - 1n);
    let thrown: unknown = null;
    try {
      issueTicket(deps, { prepared, quoted: quotedOffer(deps.clock.now()), taker: TAKER });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ApiError);
    expect((thrown as ApiError).detail?.["reason"]).toBe("below_floor");
    expect(store.get(newOrderId(deps.random))).toBeNull();
  });
});

describe("quoteMarket", () => {
  const at = unixMs(1_765_400_000_000);
  const usd = (base: typeof SOL, value: bigint, observedAt: number | null): Observed<Price> => ({
    value: { value: priceE18(value), base, quote: "usd" },
    source: { id: "coingecko", endpoint: "simple token_price" },
    observedAt: observedAt === null ? null : unixMs(observedAt),
    fetchedAt: at,
  });

  it("is buy per sell from the two USD prices, as old as the older one", () => {
    const market = quoteMarket({
      sell: usd(SOL, 150n * 10n ** 18n, at - 5_000),
      buy: usd(USDC, 10n ** 18n, at - 1_000),
      marketOut: null,
    });
    expect(market?.value).toEqual({ value: 150n * 10n ** 18n, base: SOL, quote: USDC });
    expect(market?.observedAt).toBe(at - 5_000);
  });

  it("is null when a price is missing and keeps an unknown age unknown", () => {
    expect(quoteMarket({ sell: null, buy: usd(USDC, 10n ** 18n, at), marketOut: null })).toBeNull();
    const unknown = quoteMarket({
      sell: usd(SOL, 150n * 10n ** 18n, null),
      buy: usd(USDC, 10n ** 18n, at),
      marketOut: null,
    });
    expect(unknown?.observedAt).toBeNull();
  });
});
