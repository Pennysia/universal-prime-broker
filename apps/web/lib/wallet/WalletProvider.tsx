"use client";

import { unixMs } from "@upb/core/model/amount";
import { getWallets } from "@wallet-standard/app";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type Discovery, discover, type UsableWallet } from "./discover";
import type { WalletFunding } from "./privy-funding";
import {
  createWalletStore,
  type WalletMemory,
  type WalletSigner,
  type WalletState,
  type WalletStore,
} from "./store";

export interface WalletAuth {
  readonly mode: "standard" | "privy";
  /** True when the active wallet is a Privy embedded Solana wallet. */
  readonly embedded: boolean;
  /** True when signed in (even while an embedded wallet finishes provisioning). */
  readonly signedIn: boolean;
  /** True while the lazy Privy SDK chunk is loading or initializing. */
  readonly loading: boolean;
  /** Sign-in or loader error message (Privy mode only). */
  readonly authError: string | null;
  /** Opens the Privy sign-in modal (null in Wallet Standard mode). */
  readonly openSignIn: (() => void) | null;
  /** Opens Privy's isolated private-key export modal (embedded wallets only). */
  readonly exportKey: (() => Promise<void>) | null;
  /** Privy fiat card/bank funding actions when signed in with Privy funding enabled. */
  readonly funding?: WalletFunding | null;
  /** Verified user email when signed in via Privy email/Google/Apple. */
  readonly email?: string | null;
  /** Sign-in provider label (e.g. "Google", "Apple", "Email"). */
  readonly loginMethod?: string | null;
}

export interface WalletContextValue {
  readonly store: WalletStore;
  /** Null until the page has mounted or in Privy mode. */
  readonly discovery: Discovery | null;
  readonly auth: WalletAuth;
}

export const WalletContext = createContext<WalletContextValue | null>(null);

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
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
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

  const auth = useMemo<WalletAuth>(
    () => ({
      mode: "standard",
      embedded: false,
      signedIn: state.status === "connected",
      loading: false,
      authError: null,
      openSignIn: null,
      exportKey: null,
    }),
    [state.status],
  );

  const value = useMemo<WalletContextValue>(
    () => ({ store, discovery, auth }),
    [store, discovery, auth],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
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

/** Reactive connected signer exposing signTransaction, signMessage, and signAllTransactions. */
export function useWalletSigner(): WalletSigner | null {
  const { store } = useWalletContext();
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return useMemo(() => (state.status === "connected" ? store.signer() : null), [store, state]);
}

export function useWalletAuth(): WalletAuth {
  return useWalletContext().auth;
}

const NONE: readonly UsableWallet[] = [];
const noSubscribe = () => () => {};
const none = () => NONE;

/** Every usable wallet; empty on the server, before discovery runs, or in Privy mode. */
export function useWallets(): readonly UsableWallet[] {
  const { discovery } = useWalletContext();
  return useSyncExternalStore(discovery?.subscribe ?? noSubscribe, discovery?.get ?? none, none);
}
