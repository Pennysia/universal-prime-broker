/**
 * The sign-only wallet store (design 5.1, framework-free, for useSyncExternalStore). It connects
 * one usable wallet and asks it to SIGN a transaction the server built; there is no send path.
 * A signature request times out when the ticket expires (timeout = expiresAt − now), an expired
 * ticket is never shown to the wallet, and a wallet that returns a different message is refused
 * here before anything could be submitted (the server refuses it too).
 */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { type UnixMs, type Wallet, wallet as walletAddress } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import type { Clock, Timers } from "@upb/core/model/runtime";
import type { WalletAccount } from "@wallet-standard/base";
import { MAINNET, type UsableWallet } from "./discover";

export type WalletErrorCode =
  /** No wallet connected, or it was disconnected while signing. */
  | "not_connected"
  /** The person declined in the wallet. */
  | "rejected"
  /** The wallet did not answer before the ticket expired. */
  | "timeout"
  /** The ticket had already expired: the wallet was never asked. */
  | "expired"
  /** The wallet returned a different transaction than the one it was asked to sign. */
  | "changed"
  /** The wallet connected but gave no account that can sign. */
  | "no_account"
  | "failed";

export class WalletError extends Error {
  readonly code: WalletErrorCode;
  constructor(code: WalletErrorCode) {
    super(`wallet: ${code}`);
    this.name = "WalletError";
    this.code = code;
  }
}

export type WalletStatus = "disconnected" | "connecting" | "connected";

export interface WalletState {
  status: WalletStatus;
  /** The connected (or connecting) wallet's name. */
  name: string | null;
  address: Wallet | null;
  /** The last connect error; cleared by the next connect. */
  error: WalletErrorCode | null;
}

/** What the order flow gets: an address and a way to sign. Never a way to send. */
export interface Signer {
  address: Wallet;
  signTransaction(transaction: Uint8Array, expiresAt: UnixMs): Promise<Uint8Array>;
}

/** Where the last connected wallet's name is kept (the browser's localStorage), for reconnect. */
export interface WalletMemory {
  load(): string | null;
  save(name: string | null): void;
}

export interface WalletStoreDeps {
  clock: Clock;
  timers: Pick<Timers, "setTimeout" | "clearTimeout">;
  memory?: WalletMemory;
}

export interface WalletStore {
  get(): WalletState;
  subscribe(listener: () => void): () => void;
  connect(target: UsableWallet, options?: { silent?: boolean }): Promise<void>;
  disconnect(): void;
  /**
   * Reconnects silently to the wallet last connected, once per page, when it is among `wallets`
   * and nothing is connected: a wallet that has not authorized this site stays disconnected.
   */
  reconnect(wallets: readonly UsableWallet[]): Promise<void>;
  /** The connected signer, or null. */
  signer(): Signer | null;
}

const DISCONNECTED: WalletState = {
  status: "disconnected",
  name: null,
  address: null,
  error: null,
};

/** True for the errors wallets throw when the person declines. */
export function isUserRejection(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, name, message } = error as { code?: unknown; name?: unknown; message?: unknown };
  if (code === 4001) return true;
  const text = `${typeof name === "string" ? name : ""} ${typeof message === "string" ? message : ""}`;
  return /reject|declin|denied|cancel/i.test(text);
}

/** A signing account: on mainnet and on the curve (a program address can never sign). */
function signingAccount(accounts: readonly WalletAccount[]): WalletAccount | null {
  for (const account of accounts) {
    const bytes = base58Decode(account.address);
    if (bytes === null || bytes.length !== 32 || !isOnCurve(bytes)) continue;
    if (account.chains.length > 0 && !account.chains.includes(MAINNET)) continue;
    return account;
  }
  return null;
}

const SIGNATURE_BYTES = 64;

/**
 * True when `signed` carries the same message as `sent` and a non-empty signature in
 * every slot. Byte 0 is the signature count (one byte for counts below 128).
 */
export function sameMessage(sent: Uint8Array, signed: Uint8Array): boolean {
  const count = sent[0];
  if (count === undefined || count === 0 || count > 127 || signed.length !== sent.length) {
    return false;
  }
  const messageAt = 1 + count * SIGNATURE_BYTES;
  if (signed[0] !== count) return false;
  for (let i = messageAt; i < sent.length; i += 1) if (signed[i] !== sent[i]) return false;
  for (let slot = 0; slot < count; slot += 1) {
    const from = 1 + slot * SIGNATURE_BYTES;
    if (signed.subarray(from, from + SIGNATURE_BYTES).every((byte) => byte === 0)) return false;
  }
  return true;
}

export function createWalletStore(deps: WalletStoreDeps): WalletStore {
  let state: WalletState = DISCONNECTED;
  let target: UsableWallet | null = null;
  let account: WalletAccount | null = null;
  /** Bumped by every connect, disconnect and account change, so a late answer never wins. */
  let generation = 0;
  let unfollow: (() => void) | null = null;
  const tried = new Set<string>();
  const listeners = new Set<() => void>();
  const set = (next: WalletState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  /** Signs with `signer`'s account only: after an account change the wallet is never asked. */
  async function sign(
    signer: Wallet,
    transaction: Uint8Array,
    expiresAt: UnixMs,
  ): Promise<Uint8Array> {
    const current = target;
    const from = account;
    const at = generation;
    if (current === null || from === null || from.address !== signer) {
      throw new WalletError("not_connected");
    }
    const ms = expiresAt - deps.clock.now();
    if (ms <= 0) throw new WalletError("expired");
    let timer: ReturnType<typeof deps.timers.setTimeout> | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = deps.timers.setTimeout(() => reject(new WalletError("timeout")), ms);
    });
    try {
      const outputs = await Promise.race([
        current.sign.signTransaction({ account: from, transaction, chain: MAINNET }),
        timeout,
      ]);
      if (generation !== at) throw new WalletError("not_connected");
      const signed = outputs[0]?.signedTransaction;
      if (!(signed instanceof Uint8Array) || !sameMessage(transaction, signed)) {
        throw new WalletError("changed");
      }
      return signed;
    } catch (error) {
      if (error instanceof WalletError) throw error;
      throw new WalletError(isUserRejection(error) ? "rejected" : "failed");
    } finally {
      if (timer !== null) deps.timers.clearTimeout(timer);
    }
  }

  const stopFollowing = () => {
    unfollow?.();
    unfollow = null;
  };

  const drop = () => {
    generation += 1;
    stopFollowing();
    target = null;
    account = null;
    set(DISCONNECTED);
  };

  /** standard:events: follow the wallet's account; no signing account left means disconnected. */
  const follow = (next: UsableWallet) => {
    stopFollowing();
    unfollow =
      next.events?.on("change", (change) => {
        if (target !== next || change.accounts === undefined) return;
        const chosen = signingAccount(change.accounts);
        if (chosen === null) {
          drop();
          return;
        }
        if (chosen.address === account?.address) return;
        generation += 1;
        account = chosen;
        set({ ...state, address: walletAddress(chosen.address) });
      }) ?? null;
  };

  const connect = async (next: UsableWallet, options: { silent?: boolean } = {}) => {
    generation += 1;
    const at = generation;
    const silent = options.silent === true;
    stopFollowing();
    target = null;
    account = null;
    set({ status: "connecting", name: next.name, address: null, error: null });
    let accounts: readonly WalletAccount[];
    try {
      ({ accounts } = await next.connect.connect(silent ? { silent: true } : undefined));
    } catch (error) {
      if (generation !== at) return;
      const code = silent ? null : isUserRejection(error) ? "rejected" : "failed";
      set({ ...DISCONNECTED, error: code });
      return;
    }
    if (generation !== at) return;
    const chosen = signingAccount(accounts);
    if (chosen === null) {
      set({ ...DISCONNECTED, error: silent ? null : "no_account" });
      return;
    }
    target = next;
    account = chosen;
    follow(next);
    deps.memory?.save(next.name);
    set({
      status: "connected",
      name: next.name,
      address: walletAddress(chosen.address),
      error: null,
    });
  };

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect,
    disconnect() {
      deps.memory?.save(null);
      drop();
    },
    async reconnect(wallets) {
      if (state.status !== "disconnected") return;
      const name = deps.memory?.load() ?? null;
      if (name === null || tried.has(name)) return;
      const remembered = wallets.find((wallet) => wallet.name === name);
      if (remembered === undefined) return;
      tried.add(name);
      await connect(remembered, { silent: true });
    },
    signer() {
      const address = state.address;
      if (state.status !== "connected" || address === null) return null;
      return {
        address,
        signTransaction: (transaction, expiresAt) => sign(address, transaction, expiresAt),
      };
    },
  };
}
