/**
 * Sign-only wallet store (design 5.1, framework-free, for useSyncExternalStore). Connects one
 * usable wallet and asks it to SIGN a server-built transaction; there is no send path. Connect
 * times out after CONNECT_TIMEOUT_MS and can be cancelled; sign rejects on expiry, disconnect or
 * account switch, and refuses unexpected outputs or modified messages.
 */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { type UnixMs, type Wallet, wallet as walletAddress } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import type { Clock, TimerHandle, Timers } from "@upb/core/model/runtime";
import type { WalletAccount } from "@wallet-standard/base";
import { MAINNET, type UsableWallet } from "./discover";

/** Bound on wallet connect so a locked extension cannot wedge the UI on "Connecting…". */
export const CONNECT_TIMEOUT_MS = 15_000;

export type WalletErrorCode =
  | "not_connected"
  | "rejected"
  | "timeout"
  | "expired"
  | "changed"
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
  name: string | null;
  address: Wallet | null;
  error: WalletErrorCode | null;
}

/** What the order flow gets: an address and a way to sign. Never a way to send. */
export interface Signer {
  address: Wallet;
  signTransaction(transaction: Uint8Array, expiresAt: UnixMs): Promise<Uint8Array>;
}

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
  cancelConnect(): void;
  disconnect(): void;
  reconnect(wallets: readonly UsableWallet[]): Promise<void>;
  signer(): Signer | null;
}

const DISCONNECTED: WalletState = {
  status: "disconnected",
  name: null,
  address: null,
  error: null,
};
const SIGNATURE_BYTES = 64;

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

/** True when `signed` carries the same message as `sent` and a non-empty signature per slot. */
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

function connectErrorCode(error: unknown, silent: boolean): WalletErrorCode | null {
  if (silent) return null;
  if (error instanceof WalletError) return error.code;
  return isUserRejection(error) ? "rejected" : "failed";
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

  async function sign(signer: Wallet, transaction: Uint8Array, expiresAt: UnixMs) {
    const current = target;
    const from = account;
    const at = generation;
    if (current === null || from === null || from.address !== signer) {
      throw new WalletError("not_connected");
    }
    const ms = expiresAt - deps.clock.now();
    if (ms <= 0) throw new WalletError("expired");
    let timer: TimerHandle | null = null;
    let onAbort: (() => void) | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = deps.timers.setTimeout(() => reject(new WalletError("timeout")), ms);
    });
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new WalletError("not_connected"));
      pendingSigns.add(onAbort);
    });
    try {
      const outputs = await Promise.race([
        current.sign.signTransaction({ account: from, transaction, chain: MAINNET }),
        timeout,
        aborted,
      ]);
      if (generation !== at) throw new WalletError("not_connected");
      if (!Array.isArray(outputs) || outputs.length !== 1) throw new WalletError("changed");
      const signed = outputs[0]?.signedTransaction;
      if (!(signed instanceof Uint8Array) || !sameMessage(transaction, signed)) {
        throw new WalletError("changed");
      }
      return signed;
    } catch (error) {
      if (error instanceof WalletError) throw error;
      throw new WalletError(isUserRejection(error) ? "rejected" : "failed");
    } finally {
      if (onAbort !== null) pendingSigns.delete(onAbort);
      if (timer !== null) deps.timers.clearTimeout(timer);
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
        signTransaction: (transaction, expiresAt) => sign(address, transaction, expiresAt),
      };
    },
  };
}
