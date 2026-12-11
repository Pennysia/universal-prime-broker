"use client";

import { unixMs } from "@upb/core/model/amount";
import { getWallets } from "@wallet-standard/app";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type Discovery, discover, type UsableWallet } from "./discover";
import { createWalletStore, type WalletMemory, type WalletState, type WalletStore } from "./store";

interface WalletContextValue {
  store: WalletStore;
  /** Null until the page has mounted: discovery needs `window`. */
  discovery: Discovery | null;
}

const WalletContext = createContext<WalletContextValue | null>(null);

/** Only the wallet's name is kept, so a reload can reconnect silently; never an address. */
const MEMORY_KEY = "upb.wallet";

const browserMemory: WalletMemory = {
  load() {
    try {
      return window.localStorage.getItem(MEMORY_KEY);
    } catch {
      return null;
    }
  },
  save(name) {
    try {
      if (name === null) window.localStorage.removeItem(MEMORY_KEY);
      else window.localStorage.setItem(MEMORY_KEY, name.slice(0, 64));
    } catch {
      // Storage refused (private mode): reconnect just will not happen.
    }
  },
};

const browserDeps = {
  clock: { now: () => unixMs(Date.now()) },
  timers: {
    setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
    clearTimeout: (handle: object | number) => window.clearTimeout(handle as number),
  },
  memory: browserMemory,
};

/** One wallet store and one Wallet Standard discovery for the page; nested providers reuse the outer store. */
export function WalletProvider({ children }: { children: ReactNode }) {
  const outer = useContext(WalletContext);
  if (outer !== null) return <>{children}</>;
  return <WalletRoot>{children}</WalletRoot>;
}

function WalletRoot({ children }: { children: ReactNode }) {
  const [store] = useState(() => createWalletStore(browserDeps));
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const found = discover(getWallets());
    setDiscovery(found);
    // Wallets register when they load, so try the remembered one now and as each one arrives.
    const sync = () => {
      const list = found.get();
      const current = store.get();
      if (
        current.status === "connecting" &&
        current.name !== null &&
        !list.some((wallet) => wallet.name === current.name)
      ) {
        store.cancelConnect();
      }
      void store.reconnect(list);
    };
    sync();
    const off = found.subscribe(sync);
    return () => {
      mounted.current = false;
      off();
      found.stop();
      // Defer one microtask so React strict-mode remount keeps an in-flight silent reconnect alive.
      queueMicrotask(() => {
        if (!mounted.current) store.cancelConnect();
      });
    };
  }, [store]);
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
