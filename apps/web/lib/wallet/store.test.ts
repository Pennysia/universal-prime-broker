import { isOnCurve } from "@upb/core/contract/on-curve";
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { base58Decode, base58Encode } from "@upb/core/model/base58";
import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { type UsableWallet, usable } from "./discover";
import {
  CONNECT_TIMEOUT_MS,
  createWalletStore,
  isUserRejection,
  sameMessage,
  WalletError,
} from "./store";
import { FAKE_ADDRESS, fakeAccount, fakeWallet } from "./testing";

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise<void>((resolve) => queueMicrotask(resolve));
};

/** One empty signature slot, then a v0 message. */
function unsigned(): Uint8Array {
  const bytes = new Uint8Array(1 + 64 + 8);
  bytes[0] = 1;
  bytes.set([0x80, 1, 0, 1, 2, 3, 4, 5], 65);
  return bytes;
}

function setup() {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const store = createWalletStore({ clock, timers });
  const fake = fakeWallet({ name: "Phantom" });
  const target = usable(fake.wallet) as UsableWallet;
  const at = (ms: number): UnixMs => unixMs(clock.now() + ms);
  return { clock, timers, store, fake, target, at };
}

async function connected() {
  const s = setup();
  await s.store.connect(s.target);
  const signer = s.store.signer();
  if (signer === null) throw new Error("not connected");
  return { ...s, signer };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof WalletError ? error.code : "other";
  }
}

describe("connect", () => {
  it("connects and exposes the address as the signer", async () => {
    const { store, target } = setup();
    expect(store.signer()).toBeNull();
    const pending = store.connect(target);
    expect(store.get()).toMatchObject({ status: "connecting", name: "Phantom" });
    await pending;
    expect(store.get()).toEqual({
      status: "connected",
      name: "Phantom",
      address: FAKE_ADDRESS,
      error: null,
    });
    expect(store.signer()?.address).toBe(FAKE_ADDRESS);
  });

  it("records a declined connect", async () => {
    const { store, target, fake } = setup();
    fake.behaviour = "reject";
    await store.connect(target);
    expect(store.get()).toMatchObject({ status: "disconnected", error: "rejected" });
  });

  it("refuses an account that cannot sign (off the curve)", async () => {
    let offCurve = "";
    for (let i = 1; offCurve === ""; i += 1) {
      const bytes = new Uint8Array(32).fill(i);
      if (!isOnCurve(bytes)) offCurve = base58Encode(bytes);
    }
    const { store } = setup();
    await store.connect(usable(fakeWallet({ address: offCurve }).wallet) as UsableWallet);
    expect(store.get()).toMatchObject({ status: "disconnected", error: "no_account" });
  });

  it("a later connect wins over an earlier one still pending", async () => {
    const { store, target } = setup();
    const other = usable(fakeWallet({ name: "Backpack" }).wallet) as UsableWallet;
    const first = store.connect(target);
    const second = store.connect(other);
    await Promise.all([first, second]);
    expect(store.get().name).toBe("Backpack");
  });

  it("times out a hanging connect after CONNECT_TIMEOUT_MS and clears its timer on success", async () => {
    const { store, target, timers } = setup();
    const hanging: UsableWallet = {
      ...target,
      connect: {
        version: "1.0.0",
        connect: () => new Promise(() => {}),
      },
    };
    const pending = store.connect(hanging);
    expect(store.get()).toMatchObject({ status: "connecting", name: "Phantom" });
    timers.tick(CONNECT_TIMEOUT_MS - 1);
    await flush();
    expect(store.get().status).toBe("connecting");
    timers.tick(1);
    await pending;
    expect(store.get()).toEqual({
      status: "disconnected",
      name: null,
      address: null,
      error: "timeout",
    });
    expect(timers.pending()).toBe(0);

    await store.connect(target);
    expect(store.get().status).toBe("connected");
    expect(timers.pending()).toBe(0);
  });

  it("cancelConnect aborts a hanging connect without error and ignores late resolution", async () => {
    const { store, target, fake, timers } = setup();
    const deferred: {
      resolve: ((out: { accounts: readonly (typeof fake.account)[] }) => void) | null;
    } = { resolve: null };
    const manual: UsableWallet = {
      ...target,
      connect: {
        version: "1.0.0",
        connect: () =>
          new Promise((resolve) => {
            deferred.resolve = resolve;
          }),
      },
    };
    const pending = store.connect(manual);
    expect(store.get().status).toBe("connecting");
    store.cancelConnect();
    expect(store.get()).toEqual({
      status: "disconnected",
      name: null,
      address: null,
      error: null,
    });
    expect(timers.pending()).toBe(0);
    // Settled immediately without waiting for the hanging wallet promise.
    await pending;
    deferred.resolve?.({ accounts: [fake.account] });
    await flush();
    expect(store.get().status).toBe("disconnected");

    // No-op when already connected.
    await store.connect(target);
    store.cancelConnect();
    expect(store.get().status).toBe("connected");
  });
});

describe("signTransaction", () => {
  it("returns the wallet's signed bytes for the same message", async () => {
    const { signer, fake, at } = await connected();
    const tx = unsigned();
    const signed = await signer.signTransaction(tx, at(30_000));
    expect(fake.signed).toEqual([tx]);
    expect(sameMessage(tx, signed)).toBe(true);
  });

  it("maps a decline to rejected", async () => {
    const { signer, fake, at } = await connected();
    fake.behaviour = "reject";
    expect(await codeOf(signer.signTransaction(unsigned(), at(30_000)))).toBe("rejected");
  });

  it("refuses a wallet that changed the message", async () => {
    const { signer, fake, at } = await connected();
    fake.behaviour = "tamper";
    expect(await codeOf(signer.signTransaction(unsigned(), at(30_000)))).toBe("changed");
  });

  it("times out when the ticket expires, and clears its timer after an answer", async () => {
    const { signer, fake, timers, at } = await connected();
    fake.behaviour = "hang";
    const pending = codeOf(signer.signTransaction(unsigned(), at(45_000)));
    timers.tick(44_999);
    await flush();
    timers.tick(1);
    expect(await pending).toBe("timeout");

    fake.behaviour = "sign";
    await signer.signTransaction(unsigned(), at(45_000));
    expect(timers.pending()).toBe(0);
  });

  it("never asks the wallet once the ticket has expired", async () => {
    const { signer, fake, at } = await connected();
    expect(await codeOf(signer.signTransaction(unsigned(), at(0)))).toBe("expired");
    expect(fake.signed).toEqual([]);
  });

  it("drops a signature that arrives after a disconnect", async () => {
    const { signer, store, at } = await connected();
    const pending = codeOf(signer.signTransaction(unsigned(), at(30_000)));
    store.disconnect();
    expect(await pending).toBe("not_connected");
    expect(store.signer()).toBeNull();
  });

  it("immediately rejects a hanging sign on disconnect and clears its timer", async () => {
    const { signer, store, fake, timers, at } = await connected();
    fake.behaviour = "hang";
    const pending = codeOf(signer.signTransaction(unsigned(), at(30_000)));
    expect(timers.pending()).toBe(1);
    store.disconnect();
    expect(await pending).toBe("not_connected");
    expect(timers.pending()).toBe(0);
  });

  it("immediately rejects a hanging sign when the wallet switches accounts", async () => {
    const { signer, fake, timers, at } = await connected();
    fake.behaviour = "hang";
    const pending = codeOf(signer.signTransaction(unsigned(), at(30_000)));
    fake.emit({ accounts: [fakeAccount(OTHER)] });
    expect(await pending).toBe("not_connected");
    expect(timers.pending()).toBe(0);
  });

  it("refuses signTransaction outputs when outputs is not a 1-element array", async () => {
    const tx = unsigned();
    const signed = tx.slice();
    signed.fill(9, 1, 65);
    const badOutputs: readonly unknown[] = [
      [],
      [{ signedTransaction: signed }, { signedTransaction: signed }],
      null,
      { length: 1, 0: { signedTransaction: signed } },
    ];
    for (const outputs of badOutputs) {
      const { store, target, at } = setup();
      const odd: UsableWallet = {
        ...target,
        sign: {
          ...target.sign,
          signTransaction: async () => outputs as readonly { signedTransaction: Uint8Array }[],
        },
      };
      await store.connect(odd);
      const signer = store.signer();
      if (signer === null) throw new Error("not connected");
      expect(await codeOf(signer.signTransaction(tx, at(30_000)))).toBe("changed");
    }
  });

  it("calls standard:disconnect when disconnecting if supported", async () => {
    const { store, fake } = setup();
    let disconnected = 0;
    const withDisconnect = {
      ...fake.wallet,
      features: {
        ...fake.wallet.features,
        "standard:disconnect": {
          version: "1.0.0",
          disconnect: async () => {
            disconnected += 1;
          },
        },
      },
    };
    const target = usable(withDisconnect) as UsableWallet;
    expect(target.disconnect).not.toBeNull();
    await store.connect(target);
    store.disconnect();
    await flush();
    expect(disconnected).toBe(1);
    expect(store.get().status).toBe("disconnected");
  });
});

describe("helpers", () => {
  it("recognises user rejections", () => {
    expect(isUserRejection({ code: 4001 })).toBe(true);
    expect(isUserRejection(new Error("User rejected the request."))).toBe(true);
    expect(isUserRejection(new Error("Transaction declined"))).toBe(true);
    expect(isUserRejection(new Error("network down"))).toBe(false);
    expect(isUserRejection("rejected")).toBe(false);
  });

  it("sameMessage needs equal length, equal message and a filled slot", () => {
    const tx = unsigned();
    const signed = tx.slice();
    expect(sameMessage(tx, signed)).toBe(false);
    signed.fill(1, 1, 65);
    expect(sameMessage(tx, signed)).toBe(true);
    expect(sameMessage(tx, signed.subarray(0, 70))).toBe(false);
  });
});

it("the store has no way to send", () => {
  const { store } = setup();
  expect(Object.keys(store).sort()).toEqual([
    "cancelConnect",
    "connect",
    "disconnect",
    "get",
    "reconnect",
    "signAllTransactions",
    "signMessage",
    "signer",
    "subscribe",
  ]);
});

/** A second on-curve address (the Token program id). */
const OTHER = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

function memory(initial: string | null = null) {
  let name = initial;
  return { load: () => name, save: (next: string | null) => (name = next), now: () => name };
}

describe("account events", () => {
  it("follows an account change: the new address is the taker", async () => {
    const s = await connected();
    expect(isOnCurve(base58Decode(OTHER) as Uint8Array)).toBe(true);
    s.fake.emit({ accounts: [fakeAccount(OTHER)] });
    expect(s.store.get()).toMatchObject({ status: "connected", address: OTHER });
    expect(s.store.signer()?.address).toBe(OTHER);
    s.fake.emit({ accounts: [fakeAccount("not an address")] });
    expect(s.store.get().status).toBe("disconnected");
  });

  it("drops a signature the old account gives after an account change", async () => {
    const s = await connected();
    s.fake.behaviour = "manual";
    const pending = codeOf(s.signer.signTransaction(unsigned(), s.at(30_000)));
    s.fake.emit({ accounts: [fakeAccount(OTHER)] });
    s.fake.release();
    expect(await pending).toBe("not_connected");
  });

  it("never asks the new account to sign for the address the signer was made for", async () => {
    const s = await connected();
    s.fake.emit({ accounts: [fakeAccount(OTHER)] });
    expect(await codeOf(s.signer.signTransaction(unsigned(), s.at(30_000)))).toBe("not_connected");
    expect(s.fake.signed).toHaveLength(0);
  });

  it("no signing account left means disconnected; a change without accounts is ignored", async () => {
    const s = await connected();
    s.fake.emit({ chains: ["solana:mainnet"] });
    expect(s.store.get().status).toBe("connected");
    s.fake.emit({ accounts: [] });
    expect(s.store.get()).toMatchObject({ status: "disconnected", error: null });
    expect(s.fake.listeners()).toBe(0);
  });

  it("stops listening on disconnect and on a new connect", async () => {
    const s = await connected();
    expect(s.fake.listeners()).toBe(1);
    await s.store.connect(s.target);
    expect(s.fake.listeners()).toBe(1);
    s.store.disconnect();
    expect(s.fake.listeners()).toBe(0);
  });
});

describe("silent reconnect", () => {
  function withMemory(name: string | null) {
    const clock = fixedClock();
    const remembered = memory(name);
    const store = createWalletStore({ clock, timers: fakeTimers(clock), memory: remembered });
    const fake = fakeWallet({ name: "Phantom" });
    return { store, fake, target: usable(fake.wallet) as UsableWallet, remembered };
  }

  it("reconnects silently to the remembered wallet once it has authorized this site", async () => {
    const { store, fake, target } = withMemory("Phantom");
    fake.authorized = true;
    await store.reconnect([target]);
    expect(fake.connects).toEqual([{ silent: true }]);
    expect(store.get().status).toBe("connected");
  });

  it("stays disconnected, without an error, when the wallet has not authorized it", async () => {
    const { store, fake, target } = withMemory("Phantom");
    await store.reconnect([target]);
    expect(store.get()).toMatchObject({ status: "disconnected", error: null });
    await store.reconnect([target]);
    expect(fake.connects).toHaveLength(1);
  });

  it("does nothing without a remembered wallet, or when it is not installed", async () => {
    const none = withMemory(null);
    await none.store.reconnect([none.target]);
    const other = withMemory("Backpack");
    await other.store.reconnect([other.target]);
    expect([none.fake.connects, other.fake.connects]).toEqual([[], []]);
  });

  it("remembers a connect and forgets on disconnect", async () => {
    const { store, target, remembered } = withMemory(null);
    await store.connect(target);
    expect(remembered.now()).toBe("Phantom");
    store.disconnect();
    expect(remembered.now()).toBeNull();
  });
});

describe("signMessage and signAllTransactions", () => {
  it("signs raw message bytes and refuses rejection, tampered bytes, or unsupported wallets", async () => {
    const s = await connected();
    const msg = new TextEncoder().encode('{"action":"open","symbol":"SOL"}');
    const sig = await s.signer.signMessage(msg);
    expect(sig).toBeInstanceOf(Uint8Array);
    expect(sig.length).toBe(64);
    expect(s.fake.signedMessages).toEqual([msg]);

    s.fake.behaviour = "reject";
    expect(await codeOf(s.store.signMessage(msg))).toBe("rejected");

    s.fake.behaviour = "tamper";
    expect(await codeOf(s.signer.signMessage(msg))).toBe("changed");

    const clock = fixedClock();
    const store = createWalletStore({ clock, timers: fakeTimers(clock) });
    const noMsg = fakeWallet({ name: "LegacyOnly", signMessage: false });
    await store.connect(usable(noMsg.wallet) as UsableWallet);
    expect(await codeOf(store.signMessage(msg))).toBe("unsupported");
  });

  it("aborts an in-flight signMessage on disconnect", async () => {
    const s = await connected();
    s.fake.behaviour = "manual";
    const pending = s.signer.signMessage(new Uint8Array([1, 2, 3]));
    s.store.disconnect();
    expect(await codeOf(pending)).toBe("not_connected");
  });

  it("signs a batch of transactions verifying exact bytes on every item", async () => {
    const s = await connected();
    const tx1 = unsigned();
    const tx2 = unsigned();
    tx2[tx2.length - 1] = 99;
    const items = [
      { wire: tx1, expiresAt: s.at(5_000) },
      { wire: tx2, expiresAt: s.at(10_000) },
    ];
    const signed = await s.signer.signAllTransactions(items);
    expect(signed).toHaveLength(2);
    expect(sameMessage(tx1, signed[0] as Uint8Array)).toBe(true);
    expect(sameMessage(tx2, signed[1] as Uint8Array)).toBe(true);

    s.fake.behaviour = "tamper";
    expect(await codeOf(s.store.signAllTransactions(items))).toBe("changed");

    s.fake.behaviour = "reject";
    expect(await codeOf(s.signer.signAllTransactions(items))).toBe("rejected");

    s.fake.behaviour = "sign";
    expect(
      await codeOf(
        s.signer.signAllTransactions([
          { wire: tx1, expiresAt: s.at(5_000) },
          { wire: tx2, expiresAt: s.at(0) },
        ]),
      ),
    ).toBe("expired");
  });
});
