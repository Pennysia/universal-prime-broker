import type { PrivyClientConfig } from "@privy-io/react-auth";
import { toSolanaWalletConnectors } from "@privy-io/react-auth/solana";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { isOnCurve } from "@upb/core/contract/on-curve";
import { type Wallet, wallet as walletAddress } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import { PRIVY_LOGIN_METHODS } from "./privy-config";
import { isUserRejection } from "./store";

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
