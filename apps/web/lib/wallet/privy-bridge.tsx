"use client";

import { type PrivyClientConfig, PrivyProvider, useLogin, usePrivy } from "@privy-io/react-auth";
import {
  toSolanaWalletConnectors,
  useExportWallet,
  useSignTransaction,
  useWallets,
} from "@privy-io/react-auth/solana";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { isOnCurve } from "@upb/core/contract/on-curve";
import { type UnixMs, type Wallet, wallet as walletAddress } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isInAppBrowser, PRIVY_IN_APP_LOGIN_METHODS, PRIVY_LOGIN_METHODS } from "./privy-config";
import { isUserRejection, sameMessage, WalletError } from "./store";

/**
 * Privy Solana-only sign-in bridge. This is the only module importing @privy-io/react-auth;
 * it is loaded lazily after initial paint by privy-lazy.tsx when NEXT_PUBLIC_PRIVY_APP_ID is set.
 * Wallets only sign exact server-built message bytes — there is no send path here.
 */

const RPC_HTTP = "https://api.mainnet-beta.solana.com";
const RPC_WS = "wss://api.mainnet-beta.solana.com";
const CHAIN = "solana:mainnet" as const;
const EMBEDDED_NAME = "Privy";

const isEmbedded = (w: { standardWallet: { name: string } }) =>
  w.standardWallet.name === EMBEDDED_NAME;

function validSolanaWallet(address: string | undefined): Wallet | null {
  if (address === undefined) return null;
  const bytes = base58Decode(address);
  if (bytes === null || bytes.length !== 32 || !isOnCurve(bytes)) return null;
  return walletAddress(address);
}

export interface PrivySnapshot {
  readonly ready: boolean;
  readonly authenticated: boolean;
  readonly address: Wallet | null;
  readonly walletName: string | null;
  readonly embedded: boolean;
  readonly authError: string | null;
  readonly openSignIn: () => void;
  readonly signOut: () => Promise<void>;
  readonly signTransaction: (transaction: Uint8Array, expiresAt: UnixMs) => Promise<Uint8Array>;
  readonly exportKey: (() => Promise<void>) | null;
}

export interface PrivySignInProps {
  readonly appId: string;
  readonly nonce: string | undefined;
  readonly onSnapshot: (snapshot: PrivySnapshot) => void;
}

export function PrivySignIn({ appId, nonce, onSnapshot }: PrivySignInProps) {
  const config = useMemo<PrivyClientConfig>(
    () => ({
      ...(nonce ? { scriptNonce: nonce } : {}),
      loginMethods: [...PRIVY_LOGIN_METHODS],
      appearance: {
        walletChainType: "solana-only",
        showWalletLoginFirst: false,
        walletList: ["detected_solana_wallets", "phantom", "solflare", "backpack", "jupiter"],
      },
      embeddedWallets: {
        solana: { createOnLogin: "users-without-wallets" },
        ethereum: { createOnLogin: "off" },
      },
      externalWallets: { solana: { connectors: toSolanaWalletConnectors() } },
      solana: {
        rpcs: {
          [CHAIN]: {
            rpc: createSolanaRpc(RPC_HTTP),
            rpcSubscriptions: createSolanaRpcSubscriptions(RPC_WS),
            blockExplorerUrl: "https://solscan.io",
          },
        },
      },
    }),
    [nonce],
  );

  return (
    <PrivyProvider appId={appId} config={config}>
      <PrivyBridge onSnapshot={onSnapshot} />
    </PrivyProvider>
  );
}

function PrivyBridge({ onSnapshot }: { onSnapshot: (snapshot: PrivySnapshot) => void }) {
  const { ready, authenticated, user, logout } = usePrivy();
  const [authError, setAuthError] = useState<string | null>(null);
  const { login } = useLogin({
    onComplete: () => setAuthError(null),
    onError: (code) => {
      if (String(code) !== "exited_auth_flow") setAuthError(`Sign-in failed (${String(code)}).`);
    },
  });
  const { wallets } = useWallets();
  const { signTransaction: privySign } = useSignTransaction();
  const { exportWallet } = useExportWallet();

  // Match the user's primary wallet first, then embedded Solana wallet, then first connected wallet.
  const primaryAddress = user?.wallet?.address;
  const active = useMemo(() => {
    if (!authenticated) return null;
    if (primaryAddress !== undefined) {
      const matched = wallets.find((w) => w.address === primaryAddress);
      if (matched !== undefined) return matched;
    }
    return wallets.find(isEmbedded) ?? wallets[0] ?? null;
  }, [authenticated, primaryAddress, wallets]);
  const address = validSolanaWallet(active?.address);
  const embedded = active !== null && isEmbedded(active);
  const walletName =
    active === null ? null : embedded ? "Pennysia wallet" : active.standardWallet.name;

  // Stable action callbacks reading latest Privy hooks through a ref to avoid render loops.
  const latest = useRef({ login, logout, privySign, exportWallet, active, address });
  latest.current = { login, logout, privySign, exportWallet, active, address };

  const openSignIn = useCallback(() => {
    setAuthError(null);
    const inApp = typeof navigator !== "undefined" && isInAppBrowser(navigator.userAgent);
    latest.current.login(inApp ? { loginMethods: [...PRIVY_IN_APP_LOGIN_METHODS] } : undefined);
    if (inApp) {
      setAuthError("For Google sign-in, open this page in Safari or Chrome.");
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    await latest.current.logout();
  }, []);

  const signTransaction = useCallback(
    async (transaction: Uint8Array, expiresAt: UnixMs): Promise<Uint8Array> => {
      const w = latest.current.active;
      const addr = latest.current.address;
      if (w === null || addr === null) throw new WalletError("not_connected");
      if (expiresAt - Date.now() <= 0) throw new WalletError("expired");
      try {
        const out = await latest.current.privySign({ transaction, wallet: w, chain: CHAIN });
        const signed = out.signedTransaction;
        if (!(signed instanceof Uint8Array) || !sameMessage(transaction, signed)) {
          throw new WalletError("changed");
        }
        return signed;
      } catch (err) {
        if (err instanceof WalletError) throw err;
        throw new WalletError(isUserRejection(err) ? "rejected" : "failed");
      }
    },
    [],
  );

  const exportKey = useCallback(async () => {
    const w = latest.current.active;
    if (w !== null && isEmbedded(w)) {
      await latest.current.exportWallet({ address: w.address });
    }
  }, []);

  const snapshot = useMemo<PrivySnapshot>(
    () => ({
      ready,
      authenticated,
      address,
      walletName,
      embedded,
      authError,
      openSignIn,
      signOut,
      signTransaction,
      exportKey: embedded ? exportKey : null,
    }),
    [
      ready,
      authenticated,
      address,
      walletName,
      embedded,
      authError,
      openSignIn,
      signOut,
      signTransaction,
      exportKey,
    ],
  );

  useEffect(() => {
    onSnapshot(snapshot);
  }, [onSnapshot, snapshot]);

  return null;
}
