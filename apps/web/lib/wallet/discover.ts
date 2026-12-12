/**
 * Wallet Standard discovery (design 5.1). A wallet is usable when it is on Solana mainnet and
 * offers `standard:connect` and `solana:signTransaction` with v0 transactions. The picker lists
 * every usable wallet, never just the first one. Nothing here can send: the web only ever asks a
 * wallet to sign.
 */
import type {
  SolanaSignMessageFeature,
  SolanaSignTransactionFeature,
} from "@solana/wallet-standard-features";
import type { Wallet } from "@wallet-standard/base";
import type {
  StandardConnectFeature,
  StandardDisconnectFeature,
  StandardEventsFeature,
} from "@wallet-standard/features";

export const MAINNET = "solana:mainnet";
export const CONNECT = "standard:connect";
export const DISCONNECT = "standard:disconnect";
export const EVENTS = "standard:events";
export const SIGN_TRANSACTION = "solana:signTransaction";
export const SIGN_MESSAGE = "solana:signMessage";

export type ConnectFeature = StandardConnectFeature[typeof CONNECT];
export type DisconnectFeature = StandardDisconnectFeature[typeof DISCONNECT];
export type SignFeature = SolanaSignTransactionFeature[typeof SIGN_TRANSACTION];
export type SignMessageFeature = SolanaSignMessageFeature[typeof SIGN_MESSAGE];
export type EventsFeature = StandardEventsFeature[typeof EVENTS];

/** A wallet narrowed to the features we use (disconnect, events, and signMessage are optional). */
export interface UsableWallet {
  wallet: Wallet;
  name: string;
  /** A data: image the wallet supplies; null when it is not a plain image. */
  icon: string | null;
  connect: ConnectFeature;
  disconnect: DisconnectFeature | null;
  sign: SignFeature;
  signMessage: SignMessageFeature | null;
  events: EventsFeature | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function connectOf(wallet: Wallet): ConnectFeature | null {
  const feature = wallet.features[CONNECT];
  return isObject(feature) && typeof feature["connect"] === "function"
    ? (feature as ConnectFeature)
    : null;
}

function disconnectOf(wallet: Wallet): DisconnectFeature | null {
  const feature = wallet.features[DISCONNECT];
  return isObject(feature) && typeof feature["disconnect"] === "function"
    ? (feature as DisconnectFeature)
    : null;
}

function signOf(wallet: Wallet): SignFeature | null {
  const feature = wallet.features[SIGN_TRANSACTION];
  if (!isObject(feature) || typeof feature["signTransaction"] !== "function") return null;
  const versions = feature["supportedTransactionVersions"];
  return Array.isArray(versions) && versions.includes(0) ? (feature as SignFeature) : null;
}

function signMessageOf(wallet: Wallet): SignMessageFeature | null {
  const feature = wallet.features[SIGN_MESSAGE];
  return isObject(feature) && typeof feature["signMessage"] === "function"
    ? (feature as SignMessageFeature)
    : null;
}

function eventsOf(wallet: Wallet): EventsFeature | null {
  const feature = wallet.features[EVENTS];
  return isObject(feature) && typeof feature["on"] === "function"
    ? (feature as EventsFeature)
    : null;
}

const ICON = /^data:image\/(svg\+xml|png|webp|gif|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

/** The wallet's icon when it is a base64 data image (the CSP allows data: images only). */
export function safeIcon(icon: string): string | null {
  return icon.length <= 200_000 && ICON.test(icon) ? icon : null;
}

/** The wallet narrowed to what we use, or null when it cannot sign v0 on mainnet. */
export function usable(wallet: Wallet): UsableWallet | null {
  if (!wallet.chains.includes(MAINNET)) return null;
  const connect = connectOf(wallet);
  const sign = signOf(wallet);
  if (connect === null || sign === null) return null;
  return {
    wallet,
    name: wallet.name,
    icon: safeIcon(wallet.icon),
    connect,
    disconnect: disconnectOf(wallet),
    sign,
    signMessage: signMessageOf(wallet),
    events: eventsOf(wallet),
  };
}

/** Every usable wallet, in registration order, one per name. */
export function usableWallets(wallets: readonly Wallet[]): UsableWallet[] {
  const seen = new Set<string>();
  const out: UsableWallet[] = [];
  for (const wallet of wallets) {
    const narrowed = usable(wallet);
    if (narrowed === null || seen.has(narrowed.name)) continue;
    seen.add(narrowed.name);
    out.push(narrowed);
  }
  return out;
}

/** The part of `getWallets()` from @wallet-standard/app that discovery needs (injected). */
export interface WalletRegistry {
  get(): readonly Wallet[];
  on(event: "register" | "unregister", listener: (...wallets: Wallet[]) => void): () => void;
}

export interface Discovery {
  get(): readonly UsableWallet[];
  subscribe(listener: () => void): () => void;
  /** Stops following the registry. */
  stop(): void;
}

/** Follows the registry's register/unregister events; for useSyncExternalStore. */
export function discover(registry: WalletRegistry): Discovery {
  let list = usableWallets(registry.get());
  const listeners = new Set<() => void>();
  const refresh = () => {
    list = usableWallets(registry.get());
    for (const listener of listeners) listener();
  };
  const offs = [registry.on("register", refresh), registry.on("unregister", refresh)];
  return {
    get: () => list,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      for (const off of offs.splice(0)) off();
    },
  };
}
