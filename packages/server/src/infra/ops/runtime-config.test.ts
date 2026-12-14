import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseConfig } from "@upb/config/parse";
import { ADMIN_AUDIT_MAX_ENTRIES, DEFAULT_PERPS_ALLOWED_VENUES } from "@upb/core/contract/admin";
import { unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { captureLog } from "@upb/testkit/log";
import { afterEach, describe, expect, it } from "vitest";
import { checkOrderAllowed, resolveOperatorControls, WalletDailyTracker } from "./controls";
import {
  ADMIN_OVERRIDES_FILENAME,
  createRuntimeAdminConfig,
  defaultsFromConfig,
  deriveAdminOverridesPath,
  RuntimeAdminConfig,
} from "./runtime-config";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "upb-admin-cfg-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("RuntimeAdminConfig", () => {
  it("derives defaults from Config and sibling overrides path from ORDER_STORE_PATH", () => {
    const cfg = parseConfig({
      OPS_ORDERS_PAUSED: "true",
      OPS_PAUSED_SOURCES: "jupiter,raydium",
      OPS_MAX_ORDER_USD: "25000",
      OPS_WALLET_DAILY_USD: "100000",
      PERPS_ENABLED: "1",
      PERPS_ALLOWED_VENUES: "pacifica,phoenix",
      PERPS_MAX_LEVERAGE: "15",
      PERPS_MAX_NOTIONAL_USD: "50000",
      GASLESS_ENABLED: "true",
      PRIVY_SPONSOR_ENABLED: "true",
      KORA_MAX_LAMPORTS: "500000",
      KORA_DAILY_LAMPORTS: "50000000",
      KORA_PER_WALLET_DAILY_LAMPORTS: "5000000",
      ORDER_STORE_PATH: "/var/data/orders.jsonl",
    });

    const defaults = defaultsFromConfig(cfg);
    expect(defaults).toEqual({
      ordersPaused: true,
      pausedSources: ["jupiter", "raydium"],
      maxProtocolFeeBps: 100,
      maxSlippageBps: 1000,
      maxOrderUsd: 25_000,
      walletDailyUsd: 100_000,
      perpsEnabled: true,
      perpsAllowedVenues: ["pacifica", "phoenix"],
      perpsMaxLeverage: 15,
      perpsMaxNotionalUsd: 50_000,
      gaslessEnabled: true,
      privySponsorEnabled: true,
      koraMaxLamports: "500000",
      koraDailyLamports: "50000000",
      koraPerWalletDailyLamports: "5000000",
      verifiedTokensOnlyDefault: true,
      maintenanceBanner: null,
    });
    expect(deriveAdminOverridesPath("/var/data/orders.jsonl")).toBe(
      `/var/data/${ADMIN_OVERRIDES_FILENAME}`,
    );
    expect(deriveAdminOverridesPath(null)).toBeNull();
  });

  it("defaults perpsAllowedVenues to all 8 venues when PERPS_ALLOWED_VENUES is unset", () => {
    const runtime = createRuntimeAdminConfig(parseConfig({}), { persistPath: null });
    expect(runtime.getDefaults().perpsAllowedVenues).toEqual([...DEFAULT_PERPS_ALLOWED_VENUES]);
    expect(runtime.getOverrides()).toEqual([]);

    // Defensive clone: external mutation cannot corrupt internal state.
    const rules = runtime.getRules();
    rules.pausedSources.push("mutated");
    rules.perpsAllowedVenues.pop();
    expect(runtime.getRules().pausedSources).toEqual([]);
    expect(runtime.getRules().perpsAllowedVenues).toEqual([...DEFAULT_PERPS_ALLOWED_VENUES]);
  });

  it("applies validated patches, tracks overrides and audit diffs, and fails closed on invalid updates", () => {
    const runtime = createRuntimeAdminConfig(parseConfig({}), { persistPath: null });
    const t1 = unixMs(1_760_000_001_000);

    const updated = runtime.patch(
      {
        maxProtocolFeeBps: 50,
        maxSlippageBps: 300,
        maxOrderUsd: 10_000,
        maintenanceBanner: "  High load notice  ",
      },
      "ops-admin",
      t1,
    );

    expect(updated.maxProtocolFeeBps).toBe(50);
    expect(updated.maxSlippageBps).toBe(300);
    expect(updated.maxOrderUsd).toBe(10_000);
    expect(updated.maintenanceBanner).toBe("High load notice");
    expect(runtime.getOverrides()).toEqual([
      "maxProtocolFeeBps",
      "maxSlippageBps",
      "maxOrderUsd",
      "maintenanceBanner",
    ]);

    const audit = runtime.getAudit();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.action).toBe("update_config");
    expect(audit[0]?.actor).toBe("ops-admin");
    expect(audit[0]?.changes).toEqual([
      { field: "maxProtocolFeeBps", before: 100, after: 50 },
      { field: "maxSlippageBps", before: 1000, after: 300 },
      { field: "maxOrderUsd", before: null, after: 10_000 },
      { field: "maintenanceBanner", before: null, after: "High load notice" },
    ]);

    // Hard fail-closed checks: maxProtocolFeeBps > 100 MUST fail and leave state unchanged.
    for (const invalid of [
      { maxProtocolFeeBps: 101 },
      { maxProtocolFeeBps: 150 },
      { maxProtocolFeeBps: -1 },
      { maxSlippageBps: 0 },
      { maxSlippageBps: 1001 },
      { maxOrderUsd: 0 },
      { walletDailyUsd: -50 },
      { perpsMaxLeverage: 501 },
      { koraMaxLamports: "0" },
      { unknownKey: 123 },
    ]) {
      expect(() => runtime.patch(invalid, "ops-admin", unixMs(t1 + 1000))).toThrow(ApiError);
    }
    expect(runtime.getRules().maxProtocolFeeBps).toBe(50);
    expect(runtime.getAudit()).toHaveLength(1);
  });

  it("toggles spot sources, perps venues, emergency pause, and resets to defaults", () => {
    const runtime = createRuntimeAdminConfig(parseConfig({}), { persistPath: null });
    const t0 = 1_760_000_000_000;

    runtime.toggleSource("Jupiter", true, "spot", "alice", unixMs(t0 + 1));
    expect(runtime.getRules().pausedSources).toEqual(["jupiter"]);
    runtime.toggleSource("jupiter", false, "spot", "alice", unixMs(t0 + 2));
    expect(runtime.getRules().pausedSources).toEqual([]);

    runtime.toggleSource("pacifica", true, "perps", "alice", unixMs(t0 + 3));
    expect(runtime.getRules().perpsAllowedVenues).not.toContain("pacifica");
    runtime.toggleSource("pacifica", false, "perps", "alice", unixMs(t0 + 4));
    expect(runtime.getRules().perpsAllowedVenues).toContain("pacifica");

    runtime.setOrdersPaused(true, "alice", unixMs(t0 + 5));
    expect(runtime.getRules().ordersPaused).toBe(true);
    expect(runtime.getOverrides()).toContain("ordersPaused");

    // Invalid toggle arguments fail closed.
    expect(() => runtime.toggleSource("bad id!", true, "spot", "alice", unixMs(t0 + 6))).toThrow(
      ApiError,
    );
    expect(() =>
      runtime.toggleSource("jupiter", true, "invalid" as "spot", "alice", unixMs(t0 + 6)),
    ).toThrow(ApiError);

    const reset = runtime.reset("bob", unixMs(t0 + 7));
    expect(reset).toEqual(runtime.getDefaults());
    expect(runtime.getOverrides()).toEqual([]);
    const recent = runtime.getAudit(2);
    expect(recent[0]?.action).toBe("reset_defaults");
    expect(recent[0]?.actor).toBe("bob");
    expect(recent[1]?.action).toBe("pause_orders");
  });

  it("bounds the audit ring to max 200 entries (newest first)", () => {
    const runtime = createRuntimeAdminConfig(parseConfig({}), { persistPath: null });
    const base = 1_760_000_000_000;
    for (let i = 0; i < 225; i += 1) {
      runtime.setOrdersPaused(i % 2 === 0, `op-${i}`, unixMs(base + i * 1000));
    }
    const all = runtime.getAudit();
    expect(all).toHaveLength(ADMIN_AUDIT_MAX_ENTRIES);
    expect(all[0]?.actor).toBe("op-224");
    expect(all[all.length - 1]?.actor).toBe("op-25");
    expect(runtime.getAudit(5)).toHaveLength(5);
    expect(runtime.getAudit(0)).toEqual([]);
  });

  it("persists overrides atomically without secrets and rejects tampered disk files", () => {
    const dir = makeTempDir();
    const orderStorePath = join(dir, "orders.jsonl");
    const secretToken = "test-internal-token-with-sufficient-length-32chars";
    const cfg = parseConfig({
      ORDER_STORE_PATH: orderStorePath,
      INTERNAL_TOKEN: secretToken,
      JUPITER_API_KEY: "dummy-jup-key-value",
    });

    const first = new RuntimeAdminConfig(cfg);
    expect(first.persistPath).toBe(join(dir, ADMIN_OVERRIDES_FILENAME));
    first.patch({ maxProtocolFeeBps: 30, maxOrderUsd: 12_500 }, "ops", unixMs(1_760_000_010_000));
    first.toggleSource("okx", true, "spot", "ops", unixMs(1_760_000_011_000));

    const persistedPath = first.persistPath as string;
    const rawDisk = readFileSync(persistedPath, "utf8");
    // Only non-secret override fields touch disk; never secrets or env tokens.
    expect(rawDisk).not.toContain(secretToken);
    expect(rawDisk).not.toContain("dummy-jup-key-value");
    expect(JSON.parse(rawDisk)).toEqual({
      pausedSources: ["okx"],
      maxProtocolFeeBps: 30,
      maxOrderUsd: 12_500,
    });
    expect(statSync(persistedPath).mode & 0o777).toBe(0o600);

    // Fresh instance reloads persisted overrides.
    const reloaded = new RuntimeAdminConfig(cfg);
    expect(reloaded.getRules().maxProtocolFeeBps).toBe(30);
    expect(reloaded.getRules().maxOrderUsd).toBe(12_500);
    expect(reloaded.getRules().pausedSources).toEqual(["okx"]);

    // Reset clears disk overrides back to {}.
    reloaded.reset("ops", unixMs(1_760_000_012_000));
    expect(JSON.parse(readFileSync(persistedPath, "utf8"))).toEqual({});

    // Tampered file with illegal maxProtocolFeeBps > 100 fails closed to env defaults.
    writeFileSync(persistedPath, JSON.stringify({ maxProtocolFeeBps: 500 }), "utf8");
    const log = captureLog();
    const afterTamper = new RuntimeAdminConfig(cfg, { log });
    expect(afterTamper.getRules().maxProtocolFeeBps).toBe(100);
    expect(log.events("warn")).toContain("boot.admin_overrides_invalid");
  });

  it("bridges live state to OperatorControls and checkOrderAllowed", () => {
    const runtime = createRuntimeAdminConfig(parseConfig({}), { persistPath: null });
    const tracker = new WalletDailyTracker();
    const now = unixMs(1_760_000_000_000);
    const live = () => runtime.toOperatorControls();

    expect(
      checkOrderAllowed(resolveOperatorControls(live), tracker, {
        wallet: "WalletA",
        orderUsd: 500,
        provider: "jupiter",
        now,
      }),
    ).toEqual({ ok: true });

    runtime.toggleSource("jupiter", true, "spot", "ops", now);
    expect(
      checkOrderAllowed(resolveOperatorControls(live), tracker, {
        wallet: "WalletA",
        orderUsd: 500,
        provider: "jupiter",
        now,
      }),
    ).toMatchObject({ ok: false, reason: "source_paused" });

    runtime.toggleSource("jupiter", false, "spot", "ops", now);
    runtime.patch({ maxOrderUsd: 250 }, "ops", now);
    expect(
      checkOrderAllowed(resolveOperatorControls(live), tracker, {
        wallet: "WalletA",
        orderUsd: 500,
        provider: "jupiter",
        now,
      }),
    ).toMatchObject({ ok: false, reason: "order_cap_exceeded" });

    runtime.setOrdersPaused(true, "ops", now);
    expect(
      checkOrderAllowed(resolveOperatorControls(live), tracker, {
        wallet: "WalletA",
        orderUsd: 100,
        provider: "jupiter",
        now,
      }),
    ).toMatchObject({ ok: false, reason: "orders_paused" });
  });
});
