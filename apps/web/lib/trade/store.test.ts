import { QUOTE_BOOK_EXAMPLE } from "@upb/core/contract/examples/quote";
import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import { quoteKey } from "@upb/core/contract/quote-key";
import { wallet } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import {
  createTradeStore,
  requestFor,
  selectedOffer,
  type TradeInputs,
  visibleBook,
  visibleError,
} from "./store";
import { decodeBook, decodeTokens } from "./testing";

const [SOL, USDC] = decodeTokens(TOKENS_EXAMPLE) as [
  ReturnType<typeof decodeTokens>[number],
  ReturnType<typeof decodeTokens>[number],
];
const BOOK = decodeBook(QUOTE_BOOK_EXAMPLE);
const TAKER = wallet("11111111111111111111111111111111");

function setup() {
  const clock = fixedClock();
  const store = createTradeStore({ clock }, { sell: SOL, buy: USDC, amount: "1" });
  return { clock, store };
}

describe("requestFor", () => {
  const base: TradeInputs = { sell: SOL, buy: USDC, amount: "1", slippageBps: 50 };
  it.each<[string, Partial<TradeInputs>, boolean]>([
    ["complete", {}, true],
    ["no sell token", { sell: null }, false],
    ["same token twice", { buy: SOL }, false],
    ["empty amount", { amount: "" }, false],
    ["zero", { amount: "0" }, false],
    ["too many decimals", { amount: "1.0000000001" }, false],
    ["not a number", { amount: "1,5" }, false],
  ])("%s → %s", (_, patch, ok) => {
    expect(requestFor({ ...base, ...patch }, null) !== null).toBe(ok);
  });

  it("parses the amount at the sell token's decimals, without a float", () => {
    expect(requestFor({ ...base, amount: "1.5" }, TAKER)).toEqual({
      sell: SOL.mint,
      buy: USDC.mint,
      amount: 1_500_000_000n,
      slippageBps: 50,
      taker: TAKER,
    });
  });
});

describe("createTradeStore", () => {
  it("shows a book only for the key it answers", () => {
    const { store } = setup();
    const key = store.get().key;
    expect(key).toBe(quoteKey(BOOK.request));
    store.receiveBook(key as string, BOOK);
    expect(visibleBook(store.get())).toBe(BOOK);

    store.setInputs({ amount: "2" });
    expect(store.get().key).not.toBe(key);
    expect(visibleBook(store.get())).toBeNull();
    expect(selectedOffer(store.get())).toBeNull();

    // The answer for the old key arrives late: it is dropped.
    store.receiveBook(key as string, BOOK);
    expect(visibleBook(store.get())).toBeNull();
  });

  it("never shows a stale book, even when the store still holds one", () => {
    const { store } = setup();
    store.receiveBook(store.get().key as string, BOOK);
    const state = { ...store.get(), key: "q1|other" };
    expect(visibleBook(state)).toBeNull();
  });

  it("refuses a book whose request is for another key", () => {
    const { store } = setup();
    const key = store.get().key as string;
    store.receiveBook(key, { ...BOOK, request: { ...BOOK.request, slippageBps: 100 } });
    expect(visibleBook(store.get())).toBeNull();
    expect(visibleError(store.get())).toBe("invalid_response");
  });

  it("a taker changes the key; the same inputs keep the book", () => {
    const { store } = setup();
    store.receiveBook(store.get().key as string, BOOK);
    store.setInputs({ amount: "1" });
    expect(visibleBook(store.get())).toBe(BOOK);
    store.setTaker(TAKER);
    expect(store.get().key).toContain(TAKER);
    expect(visibleBook(store.get())).toBeNull();
  });

  it("selects by offer id and falls back to the top-ranked offer", () => {
    const { store } = setup();
    store.receiveBook(store.get().key as string, BOOK);
    expect(selectedOffer(store.get())?.provider).toBe("jupiter");
    store.select("raptor:CONSTRUCTED-EXAMPLE-route");
    expect(selectedOffer(store.get())?.provider).toBe("raptor");
    store.receiveBook(store.get().key as string, { ...BOOK, offers: BOOK.offers.slice(0, 1) });
    expect(selectedOffer(store.get())?.provider).toBe("jupiter");
  });

  it("clears the selection with a new key", () => {
    const { store } = setup();
    const key = store.get().key as string;
    store.receiveBook(key, BOOK);
    store.select("raptor:CONSTRUCTED-EXAMPLE-route");
    store.setInputs({ amount: "2" });
    expect(store.get().selectedOfferId).toBeNull();
    store.setInputs({ amount: "1" });
    store.receiveBook(key, BOOK);
    expect(selectedOffer(store.get())?.provider).toBe("jupiter");
  });

  it("keeps errors per key and clears them with a new key", () => {
    const { store } = setup();
    store.receiveError(store.get().key as string, "no_offers");
    expect(visibleError(store.get())).toBe("no_offers");
    store.setInputs({ slippageBps: 100 });
    expect(visibleError(store.get())).toBeNull();
  });

  it("locks inputs, taker and selection while an order runs", () => {
    const { store } = setup();
    store.receiveBook(store.get().key as string, BOOK);
    store.setPhase("order");
    const before = store.get();
    store.setInputs({ amount: "5" });
    store.flip();
    store.setTaker(TAKER);
    store.select("raptor:CONSTRUCTED-EXAMPLE-route");
    expect(store.get()).toBe(before);
    store.setPhase("edit");
    store.flip();
    expect(store.get().inputs).toMatchObject({ sell: USDC, buy: SOL, amount: "" });
  });

  it("applies an account change made during an order once the order ends", () => {
    const { store } = setup();
    store.setTaker(TAKER);
    store.setPhase("order");
    const other = wallet("So11111111111111111111111111111111111111112");
    store.setTaker(other);
    expect(store.get().taker).toBe(TAKER);
    store.setPhase("edit");
    expect(store.get().taker).toBe(other);
    expect(store.get().key).toContain(other);
    expect(visibleBook(store.get())).toBeNull();
  });

  it("stamps the last input time", () => {
    const { store, clock } = setup();
    clock.advance(5_000);
    store.touch();
    expect(store.get().lastInputAt).toBe(clock.now());
  });
});
