"use client";

import {
  PrivyProvider,
  useLogin,
  useLoginWithEmail,
  useLoginWithOAuth,
  usePrivy,
} from "@privy-io/react-auth";
import {
  useExportWallet,
  useSignMessage,
  useSignTransaction,
  useWallets,
} from "@privy-io/react-auth/solana";
import type { UnixMs } from "@upb/core/model/amount";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  type SignInBusy,
  type SignInMethod,
  SignInModalView,
} from "../../components/wallet/SignInModal";
import { usePresence } from "../trade/use-popover";
import { isInAppBrowser, type PrivyFundingConfig } from "./privy-config";
import {
  buildPrivyConfig,
  CLOSED_PRIVY_MODAL,
  errorText,
  isEmbeddedWallet,
  type PrivyModalState,
  type PrivySnapshot,
  selectActiveWallet,
  signPrivyAllTransactions,
  signPrivyMessage,
  signPrivyTransaction,
  submitPrivyEmail,
  validSolanaWallet,
} from "./privy-helpers";
import { isUserRejection, type SignTransactionItem } from "./store";
import { usePrivyFunding } from "./use-privy-funding";

export type { PrivySnapshot };

export const NOT_READY_ERROR =
  "Sign-in is still initializing or this domain is not enabled in Privy.";

export interface PrivySignInProps {
  readonly appId: string;
  readonly nonce: string | undefined;
  readonly fundingConfig?: PrivyFundingConfig | undefined;
  readonly onSnapshot: (snapshot: PrivySnapshot) => void;
}

/** Privy Solana-only sign-in bridge; loaded lazily and signs exact server bytes only. */
export function PrivySignIn({ appId, nonce, fundingConfig, onSnapshot }: PrivySignInProps) {
  const config = useMemo(() => buildPrivyConfig(nonce), [nonce]);
  return (
    <PrivyProvider appId={appId} config={config}>
      <PrivyBridge fundingConfig={fundingConfig} onSnapshot={onSnapshot} />
    </PrivyProvider>
  );
}

function PrivyBridge({
  fundingConfig,
  onSnapshot,
}: {
  readonly fundingConfig?: PrivyFundingConfig | undefined;
  readonly onSnapshot: (snapshot: PrivySnapshot) => void;
}) {
  const { ready, authenticated, user, logout } = usePrivy();
  const [authError, setAuthError] = useState<string | null>(null);
  const [modal, setModal] = useState<PrivyModalState>(CLOSED_PRIVY_MODAL);
  const patch = useCallback((p: Partial<PrivyModalState>) => setModal((m) => ({ ...m, ...p })), []);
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
  const { wallets } = useWallets();
  const { signTransaction: privySign } = useSignTransaction();
  const { signMessage: privySignMessage } = useSignMessage();
  const { exportWallet } = useExportWallet();

  useEffect(() => {
    if (authenticated) onDone();
  }, [authenticated, onDone]);

  const primaryAddress = user?.wallet?.address;
  const active = useMemo(
    () => selectActiveWallet(authenticated, primaryAddress, wallets),
    [authenticated, primaryAddress, wallets],
  );
  const address = validSolanaWallet(active?.address);
  const embedded = active !== null && isEmbeddedWallet(active);
  const walletName = active ? "Pennysia wallet" : null;
  const email = user?.email?.address ?? user?.google?.email ?? user?.apple?.email ?? null;
  const loginMethod = user?.google
    ? "Google"
    : user?.apple
      ? "Apple"
      : user?.email
        ? "Email"
        : null;
  const funding = usePrivyFunding(address, email ?? undefined, fundingConfig);
  const latest = useRef({
    login,
    logout,
    privySign,
    privySignMessage,
    exportWallet,
    active,
    address,
  });
  latest.current = { login, logout, privySign, privySignMessage, exportWallet, active, address };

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

  const onSubmitEmail = useCallback(() => {
    if (!ready) return patch({ busy: null, error: NOT_READY_ERROR });
    return submitPrivyEmail({
      email: modal.email,
      sendCode,
      closeModal,
      patch,
      fallbackLogin: (email) =>
        latest.current.login({
          loginMethods: ["email"],
          prefill: { type: "email", value: email },
        }),
    });
  }, [ready, modal.email, sendCode, closeModal, patch]);

  const onMethod = useCallback(
    (method: SignInMethod) => {
      if (!ready) return patch({ busy: null, error: NOT_READY_ERROR });
      if (
        method === "google" &&
        typeof navigator !== "undefined" &&
        isInAppBrowser(navigator.userAgent)
      ) {
        return patch({ error: "For Google sign-in, open this page in Safari or Chrome." });
      }
      void runAction(method, () => initOAuth({ provider: method }));
    },
    [ready, initOAuth, runAction, patch],
  );

  const signOut = useCallback(async () => {
    setAuthError(null);
    await latest.current.logout();
  }, []);
  const exportKey = useCallback(async () => {
    const w = latest.current.active;
    if (w !== null && isEmbeddedWallet(w))
      await latest.current.exportWallet({ address: w.address });
  }, []);

  const signTransaction = useCallback(
    (tx: Uint8Array, exp: UnixMs) =>
      signPrivyTransaction(
        latest.current.active,
        latest.current.address,
        latest.current.privySign,
        tx,
        exp,
      ),
    [],
  );
  const signMessage = useCallback(
    (msg: Uint8Array) =>
      signPrivyMessage(
        latest.current.active,
        latest.current.address,
        latest.current.privySignMessage,
        msg,
      ),
    [],
  );
  const signAllTransactions = useCallback(
    (items: readonly SignTransactionItem[]) =>
      signPrivyAllTransactions(
        latest.current.active,
        latest.current.address,
        latest.current.privySign,
        items,
      ),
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
      signMessage,
      signAllTransactions,
      exportKey: embedded ? exportKey : null,
      funding,
      email,
      loginMethod,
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
    signMessage,
    signAllTransactions,
    exportKey,
    funding,
    email,
    loginMethod,
  ]);

  const presence = usePresence(modal.open, 240);
  if (!presence.mounted || typeof document === "undefined") return null;
  return createPortal(
    <SignInModalView
      {...modal}
      open={presence.mounted}
      state={presence.state}
      onEmailChange={(email) => patch({ email })}
      onCodeChange={(code) => patch({ code })}
      onSubmitEmail={() => void onSubmitEmail()}
      onSubmitCode={() => {
        if (!ready) return patch({ busy: null, error: NOT_READY_ERROR });
        if (modal.code.trim().length >= 6) {
          void runAction("verify", () => loginWithCode({ code: modal.code.trim() }));
        }
      }}
      onResendCode={() => void onSubmitEmail()}
      onChangeEmail={() => patch({ step: "choose", code: "", error: null })}
      onMethod={onMethod}
      onClose={closeModal}
    />,
    document.body,
  );
}
