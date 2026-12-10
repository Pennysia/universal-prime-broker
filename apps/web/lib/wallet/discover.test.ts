import { describe, expect, it } from "vitest";
import { discover, safeIcon, usable, usableWallets } from "./discover";
import { type FakeWalletOptions, fakeRegistry, fakeWallet } from "./testing";

describe("usable", () => {
  it.each<[string, FakeWalletOptions, boolean]>([
    ["mainnet, connect, v0 signing", {}, true],
    ["v0 only", { versions: [0] }, true],
    ["legacy only", { versions: ["legacy"] }, false],
    ["no versions", { versions: [] }, false],
    ["devnet only", { chains: ["solana:devnet"] }, false],
    ["another chain", { chains: ["sui:mainnet"] }, false],
    ["mainnet among others", { chains: ["solana:devnet", "solana:mainnet"] }, true],
    ["no connect", { connect: false }, false],
    ["no signTransaction", { sign: false }, false],
    ["no events (optional)", { events: false }, true],
  ])("%s → %s", (_, options, expected) => {
    expect(usable(fakeWallet(options).wallet) !== null).toBe(expected);
  });

  it("refuses a feature that is not an object with the method", () => {
    const { wallet } = fakeWallet();
    const broken = {
      ...wallet,
      features: { ...wallet.features, "solana:signTransaction": { signTransaction: "no" } },
    };
    expect(usable(broken)).toBeNull();
  });

  it("keeps events when offered", () => {
    expect(usable(fakeWallet().wallet)?.events).not.toBeNull();
    expect(usable(fakeWallet({ events: false }).wallet)?.events).toBeNull();
  });
});

describe("usableWallets", () => {
  it("lists every usable wallet in order, once per name", () => {
    const list = usableWallets([
      fakeWallet({ name: "Phantom" }).wallet,
      fakeWallet({ name: "Legacy", versions: ["legacy"] }).wallet,
      fakeWallet({ name: "Backpack" }).wallet,
      fakeWallet({ name: "Phantom" }).wallet,
    ]);
    expect(list.map((w) => w.name)).toEqual(["Phantom", "Backpack"]);
  });
});

describe("safeIcon", () => {
  it.each([
    ["data:image/png;base64,AAAA", true],
    ["data:image/svg+xml;base64,PHN2Zz4=", true],
    ["https://example.com/icon.png", false],
    ["data:text/html;base64,AAAA", false],
    ["data:image/svg+xml,<svg onload=x>", false],
  ])("%s → %s", (icon, ok) => {
    expect(safeIcon(icon) !== null).toBe(ok);
  });
});

describe("discover", () => {
  it("follows register and unregister, and stops listening", () => {
    const phantom = fakeWallet({ name: "Phantom" });
    const registry = fakeRegistry([phantom.wallet]);
    const found = discover(registry);
    let changes = 0;
    found.subscribe(() => {
      changes += 1;
    });
    expect(found.get().map((w) => w.name)).toEqual(["Phantom"]);

    const backpack = fakeWallet({ name: "Backpack" });
    registry.register(backpack.wallet);
    expect(found.get().map((w) => w.name)).toEqual(["Phantom", "Backpack"]);
    registry.register(fakeWallet({ name: "Devnet", chains: ["solana:devnet"] }).wallet);
    expect(found.get()).toHaveLength(2);

    registry.unregister(phantom.wallet);
    expect(found.get().map((w) => w.name)).toEqual(["Backpack"]);
    expect(changes).toBe(3);

    found.stop();
    expect(registry.listening()).toBe(0);
  });
});
