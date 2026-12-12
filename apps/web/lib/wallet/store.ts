/**
 * Sign-only wallet store (design 5.1, framework-free, for useSyncExternalStore). Connects one
 * usable wallet and asks it to SIGN server-built transactions or messages; there is no send path.
 * Connect times out after CONNECT_TIMEOUT_MS and can be cancelled; signing rejects on expiry,
 * disconnect or account switch, and refuses unexpected outputs or modified bytes.
 */
import { type UnixMs, type Wallet, wallet as walletAddress } from "@upb/core/model/amount";
import type { Clock, TimerHandle, Timers } from "@upb/core/model/runtime";
import type { WalletAccount } from "@wallet-standard/base";
import { MAINNET, type UsableWallet } from "./discover";
import {
  connectErrorCode,
  DISCONNECTED_STATE as DISCONNECTED,
  isUserRejection,
  isValidSignature,
  mapSignError,
  type Signer,
  type SignTransactionItem,
  sameBytes,
  sameMessage,
  signingAccount,
  verifySignedBatch,
  verifySignedMessageOutput,
  WalletError,
  type WalletErrorCode,
  type WalletMemory,
  type WalletSigner,
  type WalletState,
  type WalletStatus,
} from "./signing";

export {
  isUserRejection,
  isValidSignature,
  type Signer,
  type SignTransactionItem,
  sameBytes,
  sameMessage,
  WalletError,
  type WalletErrorCode,
  type WalletMemory,
  type WalletSigner,
  type WalletState,
  type WalletStatus,
};

/** Bound on wallet connect so a locked extension cannot wedge the UI on "Connecting…". */
export const CONNECT_TIMEOUT_MS = 15_000;

export interface WalletStoreDeps {
  clock: Clock;
  timers: Pick<Timers, "setTimeout" | "clearTimeout">;
  memory?: WalletMemory;
}

export interface WalletStore {
  get(): WalletState;
  subscribe(listener: () => void): () => void;
  connect(target: UsableWallet, options?: { silent?: boolean }): Promise<void>;
  cancelConnect(): void;
  disconnect(): void;
  reconnect(wallets: readonly UsableWallet[]): Promise<void>;
  signer(): WalletSigner | null;
  signMessage(message: Uint8Array): Promise<Uint8Array>;
  signAllTransactions(items: readonly SignTransactionItem[]): Promise<readonly Uint8Array[]>;
}

export function createWalletStore(deps: WalletStoreDeps): WalletStore {
  let state: WalletState = DISCONNECTED;
  let target: UsableWallet | null = null;
  let account: WalletAccount | null = null;
  let generation = 0;
  let unfollow: (() => void) | null = null;
  let connectTimer: TimerHandle | null = null;
  let cancelConnect: (() => void) | null = null;
  const pendingSigns = new Set<() => void>();
  const tried = new Set<string>();
  const listeners = new Set<() => void>();
  const set = (next: WalletState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const stopConnect = (abort: boolean) => {
    if (connectTimer !== null) deps.timers.clearTimeout(connectTimer);
    connectTimer = null;
    if (abort) cancelConnect?.();
    cancelConnect = null;
  };

  const abortSigns = () => {
    for (const abort of pendingSigns) abort();
    pendingSigns.clear();
  };

  function requireConnected(expected?: Wallet): {
    current: UsableWallet;
    from: WalletAccount;
    at: number;
  } {
    const current = target;
    const from = account;
    const at = generation;
    if (
      current === null ||
      from === null ||
      (expected !== undefined && from.address !== expected)
    ) {
      throw new WalletError("not_connected");
    }
    return { current, from, at };
  }

  async function withAbort<T>(work: Promise<T>, timeoutMs?: number): Promise<T> {
    let timer: TimerHandle | null = null;
    let onAbort: (() => void) | null = null;
    const races: Promise<T>[] = [
      work,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new WalletError("not_connected"));
        pendingSigns.add(onAbort);
      }),
    ];
    if (timeoutMs !== undefined) {
      races.push(
        new Promise<never>((_, reject) => {
          timer = deps.timers.setTimeout(() => reject(new WalletError("timeout")), timeoutMs);
        }),
      );
    }
    try {
      return await Promise.race(races);
    } finally {
      if (onAbort !== null) pendingSigns.delete(onAbort);
      if (timer !== null) deps.timers.clearTimeout(timer);
    }
  }

  async function signBatch(
    items: readonly SignTransactionItem[],
    expected?: Wallet,
  ): Promise<readonly Uint8Array[]> {
    const { current, from, at } = requireConnected(expected);
    if (items.length === 0) return [];
    let minMs = Number.POSITIVE_INFINITY;
    for (const item of items) {
      const ms = item.expiresAt - deps.clock.now();
      if (ms <= 0) throw new WalletError("expired");
      if (ms < minMs) minMs = ms;
    }
    try {
      const inputs = items.map((item) => ({
        account: from,
        transaction: item.wire,
        chain: MAINNET as `${string}:${string}`,
      }));
      const outputs = await withAbort(current.sign.signTransaction(...inputs), minMs);
      if (generation !== at) throw new WalletError("not_connected");
      return verifySignedBatch(items, outputs);
    } catch (error) {
      throw mapSignError(error);
    }
  }

  async function signOne(signer: Wallet, transaction: Uint8Array, expiresAt: UnixMs) {
    const [signed] = await signBatch([{ wire: transaction, expiresAt }], signer);
    if (signed === undefined) throw new WalletError("changed");
    return signed;
  }

  async function signMsg(message: Uint8Array, expected?: Wallet): Promise<Uint8Array> {
    const { current, from, at } = requireConnected(expected);
    if (current.signMessage === null) {
      throw new WalletError("unsupported", "This wallet does not support message signing.");
    }
    try {
      const outputs = await withAbort(current.signMessage.signMessage({ account: from, message }));
      if (generation !== at) throw new WalletError("not_connected");
      return verifySignedMessageOutput(message, outputs);
    } catch (error) {
      throw mapSignError(error);
    }
  }

  const reset = () => {
    generation += 1;
    stopConnect(true);
    abortSigns();
    unfollow?.();
    unfollow = null;
    target = null;
    account = null;
  };

  const drop = () => {
    reset();
    set(DISCONNECTED);
  };

  const follow = (next: UsableWallet) => {
    unfollow?.();
    unfollow =
      next.events?.on("change", (change) => {
        if (target !== next || change.accounts === undefined) return;
        const chosen = signingAccount(change.accounts);
        if (chosen === null) return drop();
        if (chosen.address === account?.address) return;
        generation += 1;
        abortSigns();
        account = chosen;
        set({ ...state, address: walletAddress(chosen.address) });
      }) ?? null;
  };

  const connect = async (next: UsableWallet, options: { silent?: boolean } = {}) => {
    reset();
    const at = generation;
    const silent = options.silent === true;
    set({ status: "connecting", name: next.name, address: null, error: null });
    let accounts: readonly WalletAccount[];
    const wait = new Promise<never>((_, reject) => {
      connectTimer = deps.timers.setTimeout(
        () => reject(new WalletError("timeout")),
        CONNECT_TIMEOUT_MS,
      );
      cancelConnect = () => reject(new WalletError("not_connected"));
    });
    try {
      ({ accounts } = await Promise.race([
        next.connect.connect(silent ? { silent: true } : undefined),
        wait,
      ]));
    } catch (error) {
      if (generation !== at) return;
      set({ ...DISCONNECTED, error: connectErrorCode(error, silent) });
      return;
    } finally {
      if (generation === at) stopConnect(false);
    }
    if (generation !== at) return;
    const chosen = signingAccount(accounts);
    if (chosen === null) return set({ ...DISCONNECTED, error: silent ? null : "no_account" });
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
    cancelConnect() {
      if (state.status === "connecting") drop();
    },
    disconnect() {
      const disconnectFn = target?.disconnect;
      deps.memory?.save(null);
      drop();
      if (disconnectFn) {
        void Promise.resolve()
          .then(() => disconnectFn.disconnect())
          .catch(() => undefined);
      }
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
        signTransaction: (transaction, expiresAt) => signOne(address, transaction, expiresAt),
        signMessage: (message) => signMsg(message, address),
        signAllTransactions: (items) => signBatch(items, address),
      };
    },
    signMessage: (message) => signMsg(message),
    signAllTransactions: (items) => signBatch(items),
  };
}
