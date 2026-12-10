/**
 * The trade screen's store (design 6.3; framework-free, for useSyncExternalStore). Inputs give a
 * quote request and its key (`quoteKey`, shared with the server). A book is stored WITH the key
 * it answers, and the screen only ever sees it through `visibleBook`, so a book for older inputs
 * is never shown next to new ones. The offer is selected by id and defaults to the top-ranked
 * one. While an order runs the inputs are locked: what the wallet signs is what is on screen. A
 * wallet account change during an order is applied when the order ends.
 */
import { parseAmountInput } from "@upb/core/amount-input";
import type { AnyErrorCode } from "@upb/core/contract/errors";
import { quoteKey } from "@upb/core/contract/quote-key";
import type { TokenInfo, UnixMs, Wallet } from "@upb/core/model/amount";
import type { Offer, QuoteBook, QuoteRequest } from "@upb/core/model/offer";
import type { Clock } from "@upb/core/model/runtime";

export const SLIPPAGE_CHOICES_BPS = [30, 50, 100] as const;
export const DEFAULT_SLIPPAGE_BPS = 50;

export interface TradeInputs {
  sell: TokenInfo | null;
  buy: TokenInfo | null;
  /** What the person typed; parsed at the sell token's decimals. */
  amount: string;
  slippageBps: number;
}

/** "edit": inputs open; "order": an order runs and inputs are locked. */
export type TradePhase = "edit" | "order";

export interface TradeState {
  inputs: TradeInputs;
  taker: Wallet | null;
  request: QuoteRequest | null;
  /** quoteKey(request), or null when the inputs make no request. */
  key: string | null;
  /** The last book, with the key it answers; read it through visibleBook. */
  book: { key: string; value: QuoteBook } | null;
  /** The last quote error, with its key. */
  error: { key: string; code: AnyErrorCode } | null;
  /** A quote for `key` is in flight. */
  loading: boolean;
  selectedOfferId: string | null;
  phase: TradePhase;
  lastInputAt: UnixMs;
}

export interface TradeStore {
  get(): TradeState;
  subscribe(listener: () => void): () => void;
  setInputs(patch: Partial<TradeInputs>): void;
  /** Swaps the two tokens and clears the amount. */
  flip(): void;
  setTaker(taker: Wallet | null): void;
  /** Records input on the panel (the refresh policy pauses after a minute without). */
  touch(): void;
  setLoading(key: string, loading: boolean): void;
  /** Stores a book for `key`; dropped when the inputs moved on or the book answers another key. */
  receiveBook(key: string, book: QuoteBook): void;
  receiveError(key: string, code: AnyErrorCode): void;
  select(offerId: string): void;
  setPhase(phase: TradePhase): void;
}

/** The quote request for these inputs, or null when they do not make one yet. */
export function requestFor(inputs: TradeInputs, taker: Wallet | null): QuoteRequest | null {
  const { sell, buy } = inputs;
  if (sell === null || buy === null || sell.mint === buy.mint) return null;
  const amount = parseAmountInput(inputs.amount, sell.decimals);
  if (!amount.ok || amount.raw === 0n) return null;
  return {
    sell: sell.mint,
    buy: buy.mint,
    amount: amount.raw,
    slippageBps: inputs.slippageBps,
    taker,
  };
}

/** The book for the current key; never one for older inputs. */
export function visibleBook(state: TradeState): QuoteBook | null {
  return state.book !== null && state.key !== null && state.book.key === state.key
    ? state.book.value
    : null;
}

/** The current key's error, if the last answer for it was one. */
export function visibleError(state: TradeState): AnyErrorCode | null {
  return state.error !== null && state.error.key === state.key ? state.error.code : null;
}

/** The selected offer by id, else the top-ranked one; null without a visible book. */
export function selectedOffer(state: TradeState): Offer | null {
  const book = visibleBook(state);
  if (book === null) return null;
  return book.offers.find((offer) => offer.id === state.selectedOfferId) ?? book.offers[0] ?? null;
}

export function createTradeStore(
  deps: { clock: Clock },
  initial: Partial<TradeInputs> = {},
): TradeStore {
  const inputs: TradeInputs = {
    sell: null,
    buy: null,
    amount: "",
    slippageBps: DEFAULT_SLIPPAGE_BPS,
    ...initial,
  };
  const request = requestFor(inputs, null);
  let state: TradeState = {
    inputs,
    taker: null,
    request,
    key: request === null ? null : quoteKey(request),
    book: null,
    error: null,
    loading: false,
    selectedOfferId: null,
    phase: "edit",
    lastInputAt: deps.clock.now(),
  };
  /** The wallet's latest account, kept while an order locks the taker and applied after it. */
  let latestTaker: Wallet | null = null;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<TradeState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  /** New inputs or taker: a new key drops the old book, its error and the selection. */
  const rekey = (next: TradeInputs, taker: Wallet | null) => {
    const nextRequest = requestFor(next, taker);
    const key = nextRequest === null ? null : quoteKey(nextRequest);
    const same = key === state.key;
    set({
      inputs: next,
      taker,
      request: nextRequest,
      key,
      book: same ? state.book : null,
      error: same ? state.error : null,
      loading: same ? state.loading : false,
      selectedOfferId: same ? state.selectedOfferId : null,
      lastInputAt: deps.clock.now(),
    });
  };

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setInputs(patch) {
      if (state.phase === "order") return;
      rekey({ ...state.inputs, ...patch }, state.taker);
    },
    flip() {
      if (state.phase === "order") return;
      const { sell, buy } = state.inputs;
      rekey({ ...state.inputs, sell: buy, buy: sell, amount: "" }, state.taker);
    },
    setTaker(taker) {
      latestTaker = taker;
      if (state.phase === "order" || taker === state.taker) return;
      rekey(state.inputs, taker);
    },
    touch() {
      set({ lastInputAt: deps.clock.now() });
    },
    setLoading(key, loading) {
      if (key === state.key && loading !== state.loading) set({ loading });
    },
    receiveBook(key, book) {
      if (key !== state.key) return;
      if (quoteKey(book.request) !== key) {
        set({ loading: false, error: { key, code: "invalid_response" } });
        return;
      }
      set({ book: { key, value: book }, error: null, loading: false });
    },
    receiveError(key, code) {
      if (key !== state.key) return;
      set({ error: { key, code }, loading: false });
    },
    select(offerId) {
      if (state.phase === "order") return;
      set({ selectedOfferId: offerId });
    },
    setPhase(phase) {
      if (phase !== state.phase) set({ phase });
      // An account change during the order: quote for the account that will sign next.
      if (phase === "edit" && latestTaker !== state.taker) rekey(state.inputs, latestTaker);
    },
  };
}
