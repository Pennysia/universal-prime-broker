/**
 * A fake Wallet Standard wallet for tests (never imported by app code). It signs by writing a
 * fixed 64-byte pattern into the first signature slot, or rejects, or never answers, and it can
 * emit `standard:events` changes.
 */
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { StandardEventsChangeProperties } from "@wallet-standard/features";

export type SignBehaviour = "sign" | "reject" | "hang" | "tamper" | "manual";

export interface FakeWalletOptions {
  name?: string;
  chains?: string[];
  versions?: readonly ("legacy" | 0 | 1)[];
  connect?: boolean;
  sign?: boolean;
  events?: boolean;
  address?: string;
}

export interface FakeWallet {
  wallet: Wallet;
  account: WalletAccount;
  behaviour: SignBehaviour;
  /** Accounts the wallet hands out on connect; silent connects get these only when authorized. */
  authorized: boolean;
  connects: { silent: boolean }[];
  signed: Uint8Array[];
  emit(change: StandardEventsChangeProperties): void;
  /** Answers the signature requests held by the "manual" behaviour. */
  release(): void;
  listeners(): number;
}

/** On the curve (the system program id), so it passes as a taker. Never signs anything real. */
export const FAKE_ADDRESS = "11111111111111111111111111111111";

export function fakeAccount(address = FAKE_ADDRESS): WalletAccount {
  return {
    address,
    publicKey: new Uint8Array(32),
    chains: ["solana:mainnet"],
    features: ["solana:signTransaction"],
  };
}

export function fakeWallet(options: FakeWalletOptions = {}): FakeWallet {
  const account = fakeAccount(options.address);
  const listeners = new Set<(change: StandardEventsChangeProperties) => void>();
  const features: Record<string, unknown> = {};
  const held: (() => void)[] = [];
  const fake: FakeWallet = {
    wallet: undefined as unknown as Wallet,
    account,
    behaviour: "sign",
    authorized: false,
    connects: [],
    signed: [],
    emit: (change) => {
      for (const listener of listeners) listener(change);
    },
    listeners: () => listeners.size,
    release: () => {
      for (const answer of held.splice(0)) answer();
    },
  };
  if (options.connect !== false) {
    features["standard:connect"] = {
      version: "1.0.0",
      connect: async (input?: { silent?: boolean }) => {
        const silent = input?.silent === true;
        fake.connects.push({ silent });
        if (silent && !fake.authorized) return { accounts: [] };
        if (!silent && fake.behaviour === "reject") throw userRejection();
        fake.authorized = true;
        return { accounts: [account] };
      },
    };
  }
  if (options.sign !== false) {
    features["solana:signTransaction"] = {
      version: "1.0.0",
      supportedTransactionVersions: options.versions ?? ["legacy", 0],
      signTransaction: (...inputs: { transaction: Uint8Array }[]) => {
        const input = inputs[0];
        if (input === undefined) return Promise.reject(new Error("no input"));
        fake.signed.push(input.transaction);
        if (fake.behaviour === "reject") return Promise.reject(userRejection());
        if (fake.behaviour === "hang") return new Promise(() => {});
        const out = input.transaction.slice();
        out.fill(9, 1, 65);
        if (fake.behaviour === "manual") {
          return new Promise((resolve) => held.push(() => resolve([{ signedTransaction: out }])));
        }
        if (fake.behaviour === "tamper") out[out.length - 1] = (out.at(-1) ?? 0) ^ 1;
        return Promise.resolve([{ signedTransaction: out }]);
      },
    };
  }
  if (options.events !== false) {
    features["standard:events"] = {
      version: "1.0.0",
      on: (_event: "change", listener: (change: StandardEventsChangeProperties) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }
  fake.wallet = {
    version: "1.0.0",
    name: options.name ?? "Fake",
    icon: "data:image/png;base64,AAAA",
    chains: (options.chains ?? ["solana:mainnet"]) as Wallet["chains"],
    features: features as Wallet["features"],
    accounts: [],
  };
  return fake;
}

/** What wallets throw when the person declines. */
export function userRejection(): Error {
  const error = new Error("User rejected the request.");
  error.name = "WalletSignTransactionError";
  return Object.assign(error, { code: 4001 });
}

/** A registry like getWallets(), driven by the test. */
export function fakeRegistry(initial: Wallet[] = []) {
  const wallets = [...initial];
  const listeners = { register: new Set<() => void>(), unregister: new Set<() => void>() };
  return {
    get: () => wallets,
    on(event: "register" | "unregister", listener: () => void) {
      listeners[event].add(listener);
      return () => listeners[event].delete(listener);
    },
    register(wallet: Wallet) {
      wallets.push(wallet);
      for (const listener of listeners.register) listener();
    },
    unregister(wallet: Wallet) {
      wallets.splice(wallets.indexOf(wallet), 1);
      for (const listener of listeners.unregister) listener();
    },
    listening: () => listeners.register.size + listeners.unregister.size,
  };
}
