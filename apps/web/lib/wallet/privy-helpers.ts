import type { PrivyClientConfig } from "@privy-io/react-auth";
import { toSolanaWalletConnectors } from "@privy-io/react-auth/solana";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { isOnCurve } from "@upb/core/contract/on-curve";
import type { UnixMs } from "@upb/core/model/amount";
import { type Wallet, wallet as walletAddress } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import type { SignInModalViewProps } from "../../components/wallet/SignInModal";
import { PRIVY_LOGIN_METHODS } from "./privy-config";

export type PrivyModalState = Pick<
  SignInModalViewProps,
  "open" | "step" | "email" | "code" | "busy" | "error"
> & {
  readonly passkeyFallback: boolean;
};

export const CLOSED_PRIVY_MODAL: PrivyModalState = {
  open: false,
  step: "choose",
  email: "",
  code: "",
  busy: null,
  error: null,
  passkeyFallback: false,
};

import {
  isUserRejection,
  isValidSignature,
  mapSignError,
  type SignTransactionItem,
  sameMessage,
  signTransactionsSequentially,
  WalletError,
} from "./signing";

export const SOLANA_MAINNET_CHAIN = "solana:mainnet" as const;
export const PASSKEY_KNOWN_KEY = "pennysia:passkey-known";

const MISSING_PASSKEY_RE =
  /not.?found|no.?passkey|no.?credential|unrecognized|unknown|invalid.?credential|not.?registered|does not exist/i;

export function isEmbeddedWallet(w: { standardWallet: { name: string } }): boolean {
  return w.standardWallet.name === "Privy";
}

export function selectActiveWallet<T extends { address: string; standardWallet: { name: string } }>(
  authenticated: boolean,
  primaryAddress: string | undefined,
  wallets: readonly T[],
): T | null {
  if (!authenticated) return null;
  return (
    (primaryAddress ? wallets.find((w) => w.address === primaryAddress) : undefined) ??
    wallets.find(isEmbeddedWallet) ??
    wallets[0] ??
    null
  );
}

export function buildPrivyConfig(nonce: string | undefined): PrivyClientConfig {
  return {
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
        [SOLANA_MAINNET_CHAIN]: {
          rpc: createSolanaRpc("https://api.mainnet-beta.solana.com"),
          rpcSubscriptions: createSolanaRpcSubscriptions("wss://api.mainnet-beta.solana.com"),
          blockExplorerUrl: "https://solscan.io",
        },
      },
    },
  };
}

/** Validates that a base58 address is an on-curve 32-byte Solana public key. */
export function validSolanaWallet(address: string | undefined): Wallet | null {
  if (address === undefined) return null;
  const bytes = base58Decode(address);
  return bytes !== null && bytes.length === 32 && isOnCurve(bytes) ? walletAddress(address) : null;
}

export function errorText(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim() !== "") return err.message;
  if (typeof err === "string" && err.trim() !== "") return err;
  return fallback;
}

export function isMissingPasskeyError(err: unknown): boolean {
  return MISSING_PASSKEY_RE.test(errorText(err, String(err)));
}

export function isCaptchaError(err: unknown): boolean {
  return /captcha|turnstile/i.test(errorText(err, ""));
}

export function markPasskeyKnown(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PASSKEY_KNOWN_KEY, "1");
  } catch {
    // Storage unavailable; skip non-sensitive browser hint.
  }
}

export function isPasskeyKnown(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PASSKEY_KNOWN_KEY) === "1";
  } catch {
    return false;
  }
}

export interface PasskeyFlowPatch {
  readonly busy?: "passkey" | "passkey-signup" | null;
  readonly error?: string | null;
  readonly passkeyFallback?: boolean;
}

export interface PasskeyFlowDeps {
  readonly loginWithPasskey: () => Promise<unknown>;
  readonly signupWithPasskey: () => Promise<unknown>;
  readonly patch: (update: PasskeyFlowPatch) => void;
  readonly markKnown?: () => void;
  readonly isKnown?: () => boolean;
}

/** Smart single-button passkey flow: tries login first, falls back to signup or inline prompt. */
export async function runPasskeyContinue({
  loginWithPasskey,
  signupWithPasskey,
  patch,
  markKnown = markPasskeyKnown,
  isKnown = isPasskeyKnown,
}: PasskeyFlowDeps): Promise<void> {
  patch({ busy: "passkey", error: null, passkeyFallback: false });
  try {
    await loginWithPasskey();
    markKnown();
  } catch (err) {
    const msg = errorText(err, String(err));
    if (msg === "exited_auth_flow" || isUserRejection(err)) return patch({ busy: null });
    if (isMissingPasskeyError(err)) {
      try {
        patch({ busy: "passkey-signup" });
        await signupWithPasskey();
        markKnown();
        return;
      } catch (signupErr) {
        if (isUserRejection(signupErr)) return patch({ busy: null });
        return patch({ busy: null, error: null, passkeyFallback: true });
      }
    }
    patch({ busy: null, error: msg, passkeyFallback: !isKnown() });
  }
}

/** Signs one transaction via Privy and enforces expiry + exact server message bytes. */
export async function signPrivyTransaction<W>(
  walletObj: W | null,
  address: Wallet | null,
  sign: (input: {
    transaction: Uint8Array;
    wallet: W;
    chain: typeof SOLANA_MAINNET_CHAIN;
  }) => Promise<{ signedTransaction: Uint8Array }>,
  transaction: Uint8Array,
  expiresAt: UnixMs,
  nowMs = Date.now(),
): Promise<Uint8Array> {
  if (walletObj === null || address === null) throw new WalletError("not_connected");
  if (expiresAt - nowMs <= 0) throw new WalletError("expired");
  try {
    const { signedTransaction } = await sign({
      transaction,
      wallet: walletObj,
      chain: SOLANA_MAINNET_CHAIN,
    });
    if (
      !(signedTransaction instanceof Uint8Array) ||
      !sameMessage(transaction, signedTransaction)
    ) {
      throw new WalletError("changed");
    }
    return signedTransaction;
  } catch (err) {
    throw mapSignError(err);
  }
}

/** Signs raw message bytes via Privy and verifies a non-zero 64-byte Ed25519 signature. */
export async function signPrivyMessage<W>(
  walletObj: W | null,
  address: Wallet | null,
  sign: (input: { message: Uint8Array; wallet: W }) => Promise<{ signature: Uint8Array }>,
  message: Uint8Array,
): Promise<Uint8Array> {
  if (walletObj === null || address === null) throw new WalletError("not_connected");
  try {
    const { signature } = await sign({ message, wallet: walletObj });
    if (!isValidSignature(signature)) throw new WalletError("failed");
    return signature;
  } catch (err) {
    throw mapSignError(err);
  }
}

/** Signs transactions sequentially via Privy, checking expiry and exact bytes on each item. */
export async function signPrivyAllTransactions<W>(
  walletObj: W | null,
  address: Wallet | null,
  sign: (input: {
    transaction: Uint8Array;
    wallet: W;
    chain: typeof SOLANA_MAINNET_CHAIN;
  }) => Promise<{ signedTransaction: Uint8Array }>,
  items: readonly SignTransactionItem[],
  now: () => number = () => Date.now(),
): Promise<readonly Uint8Array[]> {
  if (walletObj === null || address === null) throw new WalletError("not_connected");
  return signTransactionsSequentially(items, (wire, expiresAt) =>
    signPrivyTransaction(walletObj, address, sign, wire, expiresAt, now()),
  );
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
  readonly signMessage: (message: Uint8Array) => Promise<Uint8Array>;
  readonly signAllTransactions: (
    items: readonly SignTransactionItem[],
  ) => Promise<readonly Uint8Array[]>;
  readonly exportKey: (() => Promise<void>) | null;
}

export async function submitPrivyEmail(deps: {
  email: string;
  sendCode: (input: { email: string }) => Promise<unknown>;
  fallbackLogin: (email: string) => void;
  closeModal: () => void;
  patch: (update: {
    email?: string;
    code?: string;
    step?: "choose" | "code";
    busy?: "email" | null;
    error?: string | null;
  }) => void;
}): Promise<void> {
  const trimmed = deps.email.trim();
  if (!trimmed.includes("@")) return deps.patch({ error: "Enter a valid email address." });
  deps.patch({ busy: "email", error: null });
  try {
    await deps.sendCode({ email: trimmed });
    deps.patch({ email: trimmed, code: "", step: "code", busy: null });
  } catch (err) {
    if (isCaptchaError(err)) {
      deps.closeModal();
      deps.fallbackLogin(trimmed);
      return;
    }
    deps.patch({ busy: null, error: errorText(err, "Could not send verification code.") });
  }
}
