import { QUOTE_BOOK_EXAMPLE } from "@upb/core/contract/examples/quote";
import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import { ApiError } from "@upb/core/model/errors";
import type { QuoteBook, QuoteRequest } from "@upb/core/model/offer";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { createKeyedRequests } from "../api/keyed";
import { createQuoteFetcher } from "./fetch-quote";
import { createTradeStore, visibleBook, visibleError } from "./store";
import { decodeBook, decodeTokens } from "./testing";

const [SOL, USDC] = decodeTokens(TOKENS_EXAMPLE);
const BOOK = decodeBook(QUOTE_BOOK_EXAMPLE);

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise<void>((resolve) => queueMicrotask(resolve));
};

/** An api.quote whose answers the test releases by hand. */
function manualQuote() {
  const calls: {
    request: QuoteRequest;
    signal: AbortSignal | undefined;
    resolve: (book: QuoteBook) => void;
    reject: (error: unknown) => void;
  }[] = [];
  const quote = (request: QuoteRequest, options?: { signal?: AbortSignal }) =>
    new Promise<QuoteBook>((resolve, reject) => {
      calls.push({ request, signal: options?.signal, resolve, reject });
    });
  return { quote, calls };
}

function setup() {
  const clock = fixedClock();
  const store = createTradeStore({ clock }, { sell: SOL ?? null, buy: USDC ?? null, amount: "1" });
  const { quote, calls } = manualQuote();
  const fetcher = createQuoteFetcher({
    api: { quote },
    requests: createKeyedRequests<QuoteBook>(),
    store,
    clock,
  });
  store.subscribe(fetcher.sync);
  return { clock, store, calls, fetcher };
}

describe("createQuoteFetcher", () => {
  it("discards the answer for an older key and aborts its request", async () => {
    const { store, calls, fetcher } = setup();
    fetcher.fetch();
    expect(store.get().loading).toBe(true);
    const oldKey = store.get().key;

    store.setInputs({ amount: "2" });
    fetcher.fetch();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.request.amount).toBe(2_000_000_000n);
    await settle();
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(calls[1]?.signal?.aborted).toBe(false);

    calls[0]?.resolve(BOOK);
    await settle();
    expect(store.get().key).not.toBe(oldKey);
    expect(visibleBook(store.get())).toBeNull();
    expect(store.get().loading).toBe(true);

    const newer = { ...BOOK, request: calls[1]?.request as QuoteRequest };
    calls[1]?.resolve(newer);
    await settle();
    expect(visibleBook(store.get())).toBe(newer);
    expect(store.get().loading).toBe(false);
  });

  it("one request per key: a second fetch while in flight does nothing", () => {
    const { calls, fetcher } = setup();
    fetcher.fetch();
    fetcher.fetch();
    expect(calls).toHaveLength(1);
  });

  it("counts attempts and failures per key, and resets them on a success or a new key", async () => {
    const { clock, store, calls, fetcher } = setup();
    expect(fetcher.attempts()).toMatchObject({ lastAttemptAt: null, failures: 0 });

    fetcher.fetch();
    calls[0]?.reject(new ApiError("no_offers", "No offers.", undefined));
    await settle();
    expect(fetcher.attempts()).toMatchObject({ lastAttemptAt: clock.now(), failures: 1 });
    expect(visibleError(store.get())).toBe("no_offers");

    clock.advance(20_000);
    fetcher.fetch();
    calls[1]?.reject(new Error("bug"));
    await settle();
    expect(fetcher.attempts().failures).toBe(2);
    expect(visibleError(store.get())).toBe("internal");

    fetcher.fetch();
    calls[2]?.resolve(BOOK);
    await settle();
    expect(fetcher.attempts().failures).toBe(0);
    expect(visibleBook(store.get())).toBe(BOOK);

    store.setInputs({ amount: "3" });
    expect(fetcher.attempts()).toMatchObject({ lastAttemptAt: null, failures: 0 });
  });

  it("does nothing without a request; stop drops the request in flight and stays usable", async () => {
    const { store, calls, fetcher } = setup();
    store.setInputs({ amount: "" });
    fetcher.fetch();
    expect(calls).toHaveLength(0);
    store.setInputs({ amount: "1" });
    fetcher.fetch();
    fetcher.stop();
    await settle();
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(store.get().loading).toBe(false);
    calls[0]?.resolve(BOOK);
    await settle();
    expect(visibleBook(store.get())).toBeNull();
    fetcher.fetch();
    expect(calls).toHaveLength(2);
  });

  it("aborts an in-flight quote, clears loading, and skips fetches during the order phase", async () => {
    const { store, calls, fetcher } = setup();
    fetcher.fetch();
    expect(store.get().loading).toBe(true);
    expect(calls).toHaveLength(1);

    store.setPhase("order");
    await settle();
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(store.get().loading).toBe(false);

    fetcher.fetch();
    expect(calls).toHaveLength(1);

    calls[0]?.resolve(BOOK);
    await settle();
    expect(visibleBook(store.get())).toBeNull();

    store.setPhase("edit");
    fetcher.fetch();
    expect(calls).toHaveLength(2);
  });
});
