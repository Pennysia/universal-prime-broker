import type { PrivyClientConfig } from "@privy-io/react-auth";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { isOnCurve } from "@upb/core/contract/on-curve";
import type { UnixMs } from "@upb/core/model/amount";
import { type Wallet, wallet as walletAddress } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import type { SignInModalViewProps } from "../../components/wallet/SignInModal";
import { PRIVY_LOGIN_METHODS } from "./privy-config";
import type { WalletFunding } from "./privy-funding";
import {
  isValidSignature,
  mapSignError,
  type SignTransactionItem,
  sameMessage,
  signTransactionsSequentially,
  WalletError,
} from "./signing";

export type PrivyModalState = Pick<
  SignInModalViewProps,
  "open" | "step" | "email" | "code" | "busy" | "error"
>;

export const CLOSED_PRIVY_MODAL: PrivyModalState = {
  open: false,
  step: "choose",
  email: "",
  code: "",
  busy: null,
  error: null,
};

export const SOLANA_MAINNET_CHAIN = "solana:mainnet" as const;

export function isEmbeddedWallet(w: { standardWallet: { name: string } }): boolean {
  return w.standardWallet.name === "Privy";
}

export function selectActiveWallet<T extends { address: string; standardWallet: { name: string } }>(
  authenticated: boolean,
  primaryAddress: string | undefined,
  wallets: readonly T[],
): T | null {
  if (!authenticated) return null;
  const embedded = wallets.filter(isEmbeddedWallet);
  return (
    (primaryAddress ? embedded.find((w) => w.address === primaryAddress) : undefined) ??
    embedded[0] ??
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
    },
    embeddedWallets: {
      solana: { createOnLogin: "all-users" },
      ethereum: { createOnLogin: "off" },
    },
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

export function isCaptchaError(err: unknown): boolean {
  return /captcha|turnstile/i.test(errorText(err, ""));
}

/** Signs one transaction via Privy and enforces expiry timeout + exact server message bytes. */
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
  const remainingMs = expiresAt - nowMs;
  if (remainingMs <= 0) throw new WalletError("expired");
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new WalletError("expired")), remainingMs);
    });
    const { signedTransaction } = await Promise.race([
      sign({ transaction, wallet: walletObj, chain: SOLANA_MAINNET_CHAIN }),
      timeout,
    ]);
    if (
      !(signedTransaction instanceof Uint8Array) ||
      !sameMessage(transaction, signedTransaction)
    ) {
      throw new WalletError("changed");
    }
    return signedTransaction;
  } catch (err) {
    throw mapSignError(err);
  } finally {
    if (timer !== null) clearTimeout(timer);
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
  readonly funding?: WalletFunding | null;
  readonly email?: string | null;
  readonly loginMethod?: string | null;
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
