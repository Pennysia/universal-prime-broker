import { lamports, raw } from "@upb/core/model/amount";
import { addr } from "@upb/solana/balance/test-helpers";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { type BuildContext, CONTEXT_TTL_MS, createContextBook } from "./context";
import { createMemoryOrderStore } from "./store";
import { SUITE_TICKET_MS, storedOrder } from "./store-suite";
import { SOL, USDC } from "./testing";

function sampleContext(program = addr(10)): BuildContext {
  return {
    accounts: {
      wallet: addr(1),
      sell: { mint: SOL, program: TOKEN_PROGRAM },
      buy: { mint: USDC, program: TOKEN_PROGRAM },
      input: addr(2),
      output: addr(3),
      wsol: null,
      memory: [
        { id: 0, address: addr(4), bump: 255 },
        { id: 1, address: addr(5), bump: 254 },
      ],
    },
    amount: raw(1_000_000_000n),
    floor: raw(149_000_000n),
    tip: 0n,
    outputRent: lamports(0n),
    instructions: [],
    writable: [addr(1)],
    limit: 200_000,
    programs: [program],
  };
}

describe("createContextBook", () => {
  it("stores, reads, resolves programAt, and expires entries after TTL", () => {
    const clock = fixedClock();
    const book = createContextBook({ clock });
    const ctx = sampleContext(addr(42));
    book.put("o_order-0000000001", ctx);
    expect(book.get("o_order-0000000001")).toBe(ctx);
    expect(book.programAt("o_order-0000000001")(0)).toBe(addr(42));
    expect(book.programAt("o_order-0000000001")(1)).toBeNull();
    clock.advance(CONTEXT_TTL_MS);
    expect(book.get("o_order-0000000001")).toBeNull();
    expect(book.programAt("o_order-0000000001")(0)).toBeNull();
  });

  it("evicts oldest entry when no store is attached", () => {
    const clock = fixedClock();
    const book = createContextBook({ clock, maxEntries: 2 });
    book.put("o_1", sampleContext(addr(1)));
    book.put("o_2", sampleContext(addr(2)));
    book.put("o_3", sampleContext(addr(3)));
    expect(book.get("o_1")).toBeNull();
    expect(book.get("o_2")).not.toBeNull();
    expect(book.get("o_3")).not.toBeNull();
  });

  it("evicts contexts of terminal and expired orders ahead of active built and in-flight orders", () => {
    const clock = fixedClock();
    const store = createMemoryOrderStore({ clock });
    const book = createContextBook({ clock, maxEntries: 3, store });

    store.put(storedOrder("o_active_sub", clock.now(), "built"));
    store.claimSubmit("o_active_sub", clock.now(), "sig-1", Uint8Array.of(1, 2, 3));
    store.put(storedOrder("o_active_built", clock.now(), "built"));
    store.put(storedOrder("o_failed", clock.now(), "failed"));

    book.put("o_active_sub", sampleContext(addr(1)));
    book.put("o_active_built", sampleContext(addr(2)));
    book.put("o_failed", sampleContext(addr(3)));

    // Adding a 4th context evicts o_failed instead of the older active orders.
    store.put(storedOrder("o_new", clock.now(), "built"));
    book.put("o_new", sampleContext(addr(4)));
    expect(book.get("o_failed")).toBeNull();
    expect(book.get("o_active_sub")).not.toBeNull();
    expect(book.get("o_active_built")).not.toBeNull();
    expect(book.get("o_new")).not.toBeNull();
  });

  it("evicts expired-ticket built and landed contexts ahead of active orders, and built ahead of in-flight", () => {
    const clock = fixedClock();
    const store = createMemoryOrderStore({ clock });
    const book = createContextBook({ clock, maxEntries: 2, store });

    store.put(storedOrder("o_submitting", clock.now(), "built"));
    store.claimSubmit("o_submitting", clock.now(), "sig-1", Uint8Array.of(1, 2, 3));
    store.put(storedOrder("o_stale_built", clock.now(), "built"));
    book.put("o_submitting", sampleContext(addr(1)));
    book.put("o_stale_built", sampleContext(addr(2)));

    clock.advance(SUITE_TICKET_MS);
    store.put(storedOrder("o_fresh_built", clock.now(), "built"));
    book.put("o_fresh_built", sampleContext(addr(3)));
    expect(book.get("o_stale_built")).toBeNull();
    expect(book.get("o_submitting")).not.toBeNull();
    expect(book.get("o_fresh_built")).not.toBeNull();

    // When only submitting and fresh built remain, built is evicted ahead of submitting.
    store.put(storedOrder("o_next", clock.now(), "built"));
    book.put("o_next", sampleContext(addr(4)));
    expect(book.get("o_fresh_built")).toBeNull();
    expect(book.get("o_submitting")).not.toBeNull();
    expect(book.get("o_next")).not.toBeNull();
  });
});
