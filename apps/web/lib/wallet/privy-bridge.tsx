"use client";

import {
  type PrivyClientConfig,
  PrivyProvider,
  useLogin,
  useLoginWithEmail,
  useLoginWithOAuth,
  useLoginWithPasskey,
  usePrivy,
  useSignupWithPasskey,
} from "@privy-io/react-auth";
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
import { createPortal } from "react-dom";
import {
  type SignInBusy,
  type SignInMethod,
  SignInModalView,
  type SignInModalViewProps,
} from "../../components/wallet/SignInModal";
import { isInAppBrowser, PRIVY_LOGIN_METHODS } from "./privy-config";
import { isUserRejection, sameMessage, WalletError } from "./store";

const CHAIN = "solana:mainnet" as const;
const isEmbedded = (w: { standardWallet: { name: string } }) => w.standardWallet.name === "Privy";

function validSolanaWallet(address: string | undefined): Wallet | null {
  if (address === undefined) return null;
  const bytes = base58Decode(address);
  return bytes !== null && bytes.length === 32 && isOnCurve(bytes) ? walletAddress(address) : null;
}

const errorText = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message.trim()
    ? err.message
    : typeof err === "string" && err.trim()
      ? err
      : fallback;

type ModalState = Pick<SignInModalViewProps, "open" | "step" | "email" | "code" | "busy" | "error">;
const CLOSED: ModalState = {
  open: false,
  step: "choose",
  email: "",
  code: "",
  busy: null,
  error: null,
};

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

/** Privy Solana-only sign-in bridge; loaded lazily and signs exact server bytes only. */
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
            rpc: createSolanaRpc("https://api.mainnet-beta.solana.com"),
            rpcSubscriptions: createSolanaRpcSubscriptions("wss://api.mainnet-beta.solana.com"),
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
  const [modal, setModal] = useState<ModalState>(CLOSED);
  const patch = useCallback((p: Partial<ModalState>) => setModal((m) => ({ ...m, ...p })), []);
  const closeModal = useCallback(() => patch({ open: false, busy: null, error: null }), [patch]);
  const onDone = useCallback(() => {
    setAuthError(null);
    closeModal();
  }, [closeModal]);
  const onFail = useCallback((err: unknown) => {
    const text = String(err);
    const skip = text === "exited_auth_flow" || isUserRejection(err);
    setModal((m) => ({
      ...m,
      busy: null,
      error: skip ? m.error : errorText(err, `Sign-in failed (${text}).`),
    }));
  }, []);
  const cbs = { onComplete: onDone, onError: onFail };
  const { login } = useLogin({
    onComplete: onDone,
    onError: (e) =>
      String(e) !== "exited_auth_flow" && setAuthError(`Sign-in failed (${String(e)}).`),
  });
  const { sendCode, loginWithCode } = useLoginWithEmail(cbs);
  const { initOAuth } = useLoginWithOAuth(cbs);
  const { loginWithPasskey } = useLoginWithPasskey(cbs);
  const { signupWithPasskey } = useSignupWithPasskey(cbs);
  const { wallets } = useWallets();
  const { signTransaction: privySign } = useSignTransaction();
  const { exportWallet } = useExportWallet();
  useEffect(() => {
    if (authenticated) onDone();
  }, [authenticated, onDone]);
  const primaryAddress = user?.wallet?.address;
  const active = useMemo(
    () =>
      !authenticated
        ? null
        : ((primaryAddress ? wallets.find((w) => w.address === primaryAddress) : undefined) ??
          wallets.find(isEmbedded) ??
          wallets[0] ??
          null),
    [authenticated, primaryAddress, wallets],
  );
  const address = validSolanaWallet(active?.address);
  const embedded = active !== null && isEmbedded(active);
  const walletName = active ? (embedded ? "Pennysia wallet" : active.standardWallet.name) : null;
  const latest = useRef({ login, logout, privySign, exportWallet, active, address });
  latest.current = { login, logout, privySign, exportWallet, active, address };
  const openSignIn = useCallback(() => {
    setAuthError(null);
    patch({ open: true, step: "choose", code: "", busy: null, error: null });
  }, [patch]);
  const runAction = useCallback(
    async (kind: SignInBusy, fn: () => Promise<unknown>) => {
      patch({ busy: kind, error: null });
      try {
        await fn();
      } catch (err) {
        onFail(err);
      }
    },
    [onFail, patch],
  );

  const onSubmitEmail = useCallback(async () => {
    const trimmed = modal.email.trim();
    if (!trimmed.includes("@")) return patch({ error: "Enter a valid email address." });
    patch({ busy: "email", error: null });
    try {
      await sendCode({ email: trimmed });
      patch({ email: trimmed, code: "", step: "code", busy: null });
    } catch (err) {
      if (/captcha|turnstile/i.test(errorText(err, ""))) {
        closeModal();
        latest.current.login({
          loginMethods: ["email"],
          prefill: { type: "email", value: trimmed },
        });
        return;
      }
      patch({ busy: null, error: errorText(err, "Could not send verification code.") });
    }
  }, [modal.email, sendCode, closeModal, patch]);

  const onMethod = useCallback(
    (method: SignInMethod) => {
      if (method === "wallet") {
        closeModal();
        latest.current.login({ loginMethods: ["wallet"] });
        return;
      }
      if (
        method === "google" &&
        typeof navigator !== "undefined" &&
        isInAppBrowser(navigator.userAgent)
      ) {
        return patch({ error: "For Google sign-in, open this page in Safari or Chrome." });
      }
      const calls = {
        google: () => initOAuth({ provider: "google" }),
        apple: () => initOAuth({ provider: "apple" }),
        "passkey-login": () => loginWithPasskey(),
        "passkey-signup": () => signupWithPasskey(),
      };
      void runAction(method, calls[method]);
    },
    [closeModal, initOAuth, loginWithPasskey, signupWithPasskey, runAction, patch],
  );

  const signOut = useCallback(async () => {
    setAuthError(null);
    await latest.current.logout();
  }, []);
  const exportKey = useCallback(async () => {
    const w = latest.current.active;
    if (w !== null && isEmbedded(w)) await latest.current.exportWallet({ address: w.address });
  }, []);

  const signTransaction = useCallback(
    async (transaction: Uint8Array, expiresAt: UnixMs): Promise<Uint8Array> => {
      const { active: w, address: addr, privySign: sign } = latest.current;
      if (w === null || addr === null) throw new WalletError("not_connected");
      if (expiresAt - Date.now() <= 0) throw new WalletError("expired");
      try {
        const { signedTransaction: s } = await sign({ transaction, wallet: w, chain: CHAIN });
        if (!(s instanceof Uint8Array) || !sameMessage(transaction, s))
          throw new WalletError("changed");
        return s;
      } catch (err) {
        if (err instanceof WalletError) throw err;
        throw new WalletError(isUserRejection(err) ? "rejected" : "failed");
      }
    },
    [],
  );

  const snapRef = useRef(onSnapshot);
  snapRef.current = onSnapshot;
  useEffect(() => {
    snapRef.current({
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
    });
  }, [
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
  ]);

  if (!modal.open || typeof document === "undefined") return null;
  return createPortal(
    <SignInModalView
      {...modal}
      onEmailChange={(email) => patch({ email })}
      onCodeChange={(code) => patch({ code })}
      onSubmitEmail={() => void onSubmitEmail()}
      onSubmitCode={() =>
        modal.code.trim().length >= 6 &&
        void runAction("verify", () => loginWithCode({ code: modal.code.trim() }))
      }
      onResendCode={() => void onSubmitEmail()}
      onChangeEmail={() => patch({ step: "choose", code: "", error: null })}
      onMethod={onMethod}
      onClose={closeModal}
    />,
    document.body,
  );
}
