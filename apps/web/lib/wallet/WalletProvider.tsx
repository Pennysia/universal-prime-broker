"use client";

import { unixMs } from "@upb/core/model/amount";
import { getWallets } from "@wallet-standard/app";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { type Discovery, discover, type UsableWallet } from "./discover";
import { createWalletStore, type WalletState, type WalletStore } from "./store";

interface WalletContextValue {
  store: WalletStore;
  /** Null until the page has mounted: discovery needs `window`. */
  discovery: Discovery | null;
}

const WalletContext = createContext<WalletContextValue | null>(null);

const browserDeps = {
  clock: { now: () => unixMs(Date.now()) },
  timers: {
    setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
    clearTimeout: (handle: object | number) => window.clearTimeout(handle as number),
  },
};

/** One wallet store and one Wallet Standard discovery for the page. */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createWalletStore(browserDeps));
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  useEffect(() => {
    const found = discover(getWallets());
    setDiscovery(found);
    return () => found.stop();
  }, []);
  return <WalletContext.Provider value={{ store, discovery }}>{children}</WalletContext.Provider>;
}

function useWalletContext(): WalletContextValue {
  const value = useContext(WalletContext);
  if (value === null) throw new Error("useWallet: no WalletProvider above this component");
  return value;
}

export function useWalletStore(): WalletStore {
  return useWalletContext().store;
}

export function useWallet(): WalletState {
  const { store } = useWalletContext();
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

const NONE: readonly UsableWallet[] = [];
const noSubscribe = () => () => {};
const none = () => NONE;

/** Every usable wallet; empty on the server and before discovery runs. */
export function useWallets(): readonly UsableWallet[] {
  const { discovery } = useWalletContext();
  return useSyncExternalStore(discovery?.subscribe ?? noSubscribe, discovery?.get ?? none, none);
}
