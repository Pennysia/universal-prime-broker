"use client";

import {
  type ComponentType,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PrivySignInProps, PrivySnapshot } from "./privy-bridge";
import {
  type SignTransactionItem,
  WalletError,
  type WalletSigner,
  type WalletState,
  type WalletStore,
} from "./store";
import { type WalletAuth, WalletContext, type WalletContextValue } from "./WalletProvider";

type SignInComponent = ComponentType<PrivySignInProps>;

const LOAD_FAILED = "Sign-in could not load. Check your connection, then try again.";

export function toWalletState(snapshot: PrivySnapshot | null): WalletState {
  if (snapshot === null) {
    return { status: "disconnected", name: null, address: null, error: null };
  }
  if (snapshot.authenticated && snapshot.address !== null) {
    return {
      status: "connected",
      name: snapshot.walletName,
      address: snapshot.address,
      error: null,
    };
  }
  if (snapshot.authenticated && snapshot.address === null) {
    return { status: "connecting", name: "Pennysia wallet", address: null, error: null };
  }
  return { status: "disconnected", name: null, address: null, error: null };
}

/**
 * Lazily loads Privy after initial paint and mounts it beside `{children}` (never around them),
 * so Privy's ~1 MB chunk never delays SSR/hydration or remounts page state when it arrives.
 */
export function PrivyWalletProvider({
  appId,
  nonce,
  children,
  load = () => import("./privy-bridge").then((m) => m.PrivySignIn),
}: {
  readonly appId: string;
  readonly nonce: string | undefined;
  readonly children: ReactNode;
  readonly load?: () => Promise<SignInComponent>;
}) {
  const [SignInImpl, setSignInImpl] = useState<SignInComponent | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<PrivySnapshot | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries the dynamic import; load is fixed per mount.
  useEffect(() => {
    let active = true;
    setFailed(false);
    load()
      .then((impl) => {
        if (active) setSignInImpl(() => impl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const listenersRef = useRef(new Set<() => void>());
  const stateRef = useRef<WalletState>(toWalletState(null));
  const snapshotRef = useRef<PrivySnapshot | null>(null);

  const nextState = useMemo(() => toWalletState(snapshot), [snapshot]);

  useEffect(() => {
    snapshotRef.current = snapshot;
    stateRef.current = nextState;
    for (const listener of listenersRef.current) listener();
  }, [snapshot, nextState]);

  const store = useMemo<WalletStore>(
    () => ({
      get: () => stateRef.current,
      subscribe(listener) {
        listenersRef.current.add(listener);
        return () => {
          listenersRef.current.delete(listener);
        };
      },
      async connect() {
        snapshotRef.current?.openSignIn();
      },
      cancelConnect() {
        // Privy manages its own modal dismissal.
      },
      disconnect() {
        void snapshotRef.current?.signOut().catch(() => undefined);
      },
      async reconnect() {
        // Privy restores returning sessions automatically.
      },
      signer(): WalletSigner | null {
        const snap = snapshotRef.current;
        if (snap === null || !snap.authenticated || snap.address === null) return null;
        return {
          address: snap.address,
          signTransaction: (tx, expiresAt) => snap.signTransaction(tx, expiresAt),
          signMessage: (message) => snap.signMessage(message),
          signAllTransactions: (items) => snap.signAllTransactions(items),
        };
      },
      async signMessage(message: Uint8Array): Promise<Uint8Array> {
        const snap = snapshotRef.current;
        if (snap === null || !snap.authenticated || snap.address === null) {
          throw new WalletError("not_connected");
        }
        return snap.signMessage(message);
      },
      async signAllTransactions(
        items: readonly SignTransactionItem[],
      ): Promise<readonly Uint8Array[]> {
        const snap = snapshotRef.current;
        if (snap === null || !snap.authenticated || snap.address === null) {
          throw new WalletError("not_connected");
        }
        return snap.signAllTransactions(items);
      },
    }),
    [],
  );

  const retryLoad = useCallback(() => setAttempt((n) => n + 1), []);

  const auth = useMemo<WalletAuth>(
    () => ({
      mode: "privy",
      embedded: snapshot?.embedded ?? false,
      signedIn: snapshot?.authenticated ?? false,
      loading: !failed && (snapshot === null || !snapshot.ready),
      authError: failed ? LOAD_FAILED : (snapshot?.authError ?? null),
      openSignIn: failed ? retryLoad : (snapshot?.openSignIn ?? null),
      exportKey: snapshot?.exportKey ?? null,
    }),
    [snapshot, failed, retryLoad],
  );

  const contextValue = useMemo<WalletContextValue>(
    () => ({ store, discovery: null, auth }),
    [store, auth],
  );

  const signInNode = useMemo(
    () => (SignInImpl ? <SignInImpl appId={appId} nonce={nonce} onSnapshot={setSnapshot} /> : null),
    [SignInImpl, appId, nonce],
  );

  return (
    <WalletContext.Provider value={contextValue}>
      {children}
      {signInNode}
    </WalletContext.Provider>
  );
}
