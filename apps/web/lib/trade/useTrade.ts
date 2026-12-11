"use client";

import { type TokenInfo, unixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteBook } from "@upb/core/model/offer";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useApiContext } from "../api/ApiProvider";
import type { KeyedRequests } from "../api/keyed";
import { createQuoteFetcher, type QuoteFetcher } from "./fetch-quote";
import { createRefreshTimer } from "./refresh";
import { createTradeStore, type TradeState, type TradeStore, visibleBook } from "./store";

const clock = { now: () => unixMs(Date.now()) };
const timers = {
  setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
  clearTimeout: (handle: object | number) => window.clearTimeout(handle as number),
};

export interface InitialPair {
  readonly sellSymbol?: string;
  readonly buySymbol?: string;
}

/** The pair the screen opens with: explicit symbols when given, else SOL → USDC, else first two. */
export function defaultPair(
  tokens: readonly TokenInfo[],
  preferred?: InitialPair,
): { sell: TokenInfo; buy: TokenInfo } | null {
  const sellSym = preferred?.sellSymbol ?? "SOL";
  const buySym = preferred?.buySymbol ?? "USDC";
  const sell = tokens.find((token) => token.symbol === sellSym) ?? tokens[0];
  const buy =
    tokens.find((token) => token.symbol === buySym && token !== sell) ??
    tokens.find((token) => token !== sell);
  return sell === undefined || buy === undefined ? null : { sell, buy };
}

export interface Trade {
  state: TradeState;
  store: TradeStore;
  fetcher: QuoteFetcher;
}

/**
 * The trade screen's store, quote fetcher and refresh timer: quotes follow the inputs and the
 * refresh policy, pause while the tab is hidden, and resume on input or focus.
 */
export function useTrade(
  tokens: readonly TokenInfo[] | null,
  taker: Wallet | null,
  initialPair?: InitialPair,
): Trade {
  const { api, requests } = useApiContext();
  const [parts] = useState(() => {
    const store = createTradeStore({ clock });
    const fetcher = createQuoteFetcher({
      api,
      requests: requests as KeyedRequests<QuoteBook>,
      store,
      clock,
    });
    return { store, fetcher };
  });
  const { store, fetcher } = parts;
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);

  useEffect(() => {
    const snapshot = () => {
      const current = store.get();
      const attempts = fetcher.attempts();
      return {
        visible: document.visibilityState === "visible",
        hasRequest: current.request !== null,
        ordering: current.phase === "order",
        loading: current.loading,
        lastInputAt: current.lastInputAt,
        lastAttemptAt: attempts.lastAttemptAt,
        failures: attempts.failures,
        expiresAt: visibleBook(current)?.expiresAt ?? null,
      };
    };
    const timer = createRefreshTimer({ clock, timers }, snapshot, () => fetcher.fetch());
    const offStore = store.subscribe(() => {
      fetcher.sync();
      timer.poke();
    });
    const onVisible = () => timer.poke();
    const onFocus = () => store.touch();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    fetcher.sync();
    timer.poke();
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      offStore();
      timer.stop();
      fetcher.stop();
    };
  }, [store, fetcher]);

  const sellSymbol = initialPair?.sellSymbol;
  const buySymbol = initialPair?.buySymbol;
  useEffect(() => {
    if (tokens === null) return;
    const { sell, buy } = store.get().inputs;
    if (sell !== null || buy !== null) return;
    const pref =
      sellSymbol !== undefined || buySymbol !== undefined
        ? {
            ...(sellSymbol === undefined ? {} : { sellSymbol }),
            ...(buySymbol === undefined ? {} : { buySymbol }),
          }
        : undefined;
    const pair = defaultPair(tokens, pref);
    if (pair !== null) store.setInputs(pair);
  }, [tokens, store, sellSymbol, buySymbol]);

  useEffect(() => {
    store.setTaker(taker);
  }, [taker, store]);

  return { state, store, fetcher };
}

/** Re-renders at `at` (and not before), so a label that depends on the time stays right. */
export function useRenderAt(at: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === null) return;
    const wait = at - Date.now();
    if (wait <= 0) return;
    const id = window.setTimeout(() => setNow(Date.now()), wait + 5);
    return () => window.clearTimeout(id);
  }, [at]);
  return Math.max(now, Date.now());
}
