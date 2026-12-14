import { describe, expect, it } from "vitest";
import { unixMs } from "../model/amount";
import {
  ADMIN_AUDIT_MAX_ENTRIES,
  ADMIN_MAX_BANNER_LENGTH,
  ADMIN_MAX_PERPS_LEVERAGE,
  ADMIN_MAX_PROTOCOL_FEE_BPS,
  ADMIN_MAX_SLIPPAGE_BPS,
  AdminIntegrationItemSchema,
  AdminOrdersPauseRequestSchema,
  AdminPatchSchema,
  type AdminPolicyRules,
  AdminPolicyRulesSchema,
  type AdminSnapshot,
  AdminSnapshotSchema,
  AdminToggleSourceRequestSchema,
  DEFAULT_PERPS_ALLOWED_VENUES,
} from "./admin";
import { decode, encode, parseWire } from "./codec";

const VALID_RULES: AdminPolicyRules = {
  ordersPaused: false,
  pausedSources: ["jupiter", "okx"],
  maxProtocolFeeBps: 100,
  maxSlippageBps: 1000,
  maxOrderUsd: 50_000,
  walletDailyUsd: 250_000,
  perpsEnabled: true,
  perpsAllowedVenues: [...DEFAULT_PERPS_ALLOWED_VENUES],
  perpsMaxLeverage: 20,
  perpsMaxNotionalUsd: 100_000,
  gaslessEnabled: true,
  privySponsorEnabled: false,
  koraMaxLamports: "1000000",
  koraDailyLamports: "100000000",
  koraPerWalletDailyLamports: "10000000",
  verifiedTokensOnlyDefault: true,
  maintenanceBanner: "Scheduled RPC check at 04:00 UTC",
};

describe("admin wire contract", () => {
  it("accepts valid AdminPolicyRules and boundary values", () => {
    const parsed = parseWire(AdminPolicyRulesSchema, VALID_RULES);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toEqual(VALID_RULES);

    const minBounds = parseWire(AdminPolicyRulesSchema, {
      ...VALID_RULES,
      pausedSources: [],
      maxProtocolFeeBps: 0,
      maxSlippageBps: 1,
      maxOrderUsd: null,
      walletDailyUsd: null,
      perpsAllowedVenues: [],
      perpsMaxLeverage: 1,
      perpsMaxNotionalUsd: null,
      koraMaxLamports: null,
      koraDailyLamports: null,
      koraPerWalletDailyLamports: null,
      maintenanceBanner: null,
    });
    expect(minBounds.ok).toBe(true);

    const maxBounds = parseWire(AdminPolicyRulesSchema, {
      ...VALID_RULES,
      maxProtocolFeeBps: ADMIN_MAX_PROTOCOL_FEE_BPS,
      maxSlippageBps: ADMIN_MAX_SLIPPAGE_BPS,
      perpsMaxLeverage: ADMIN_MAX_PERPS_LEVERAGE,
      maintenanceBanner: "x".repeat(ADMIN_MAX_BANNER_LENGTH),
    });
    expect(maxBounds.ok).toBe(true);
  });

  it("hard-caps maxProtocolFeeBps at 100 bps (1.00%) and rejects non-integers", () => {
    for (const badFee of [101, 150, 1000, -1, 12.5, Number.NaN, Number.POSITIVE_INFINITY, "50"]) {
      const res = parseWire(AdminPatchSchema, { maxProtocolFeeBps: badFee });
      expect(res.ok, `expected ${String(badFee)} to fail`).toBe(false);
    }
    expect(parseWire(AdminPatchSchema, { maxProtocolFeeBps: 0 }).ok).toBe(true);
    expect(parseWire(AdminPatchSchema, { maxProtocolFeeBps: 25 }).ok).toBe(true);
    expect(parseWire(AdminPatchSchema, { maxProtocolFeeBps: 100 }).ok).toBe(true);
  });

  it("validates slippage, USD caps, leverage, and bigint lamport strings strictly", () => {
    for (const badSlip of [0, -1, 1001, 50.5, "100"]) {
      expect(parseWire(AdminPatchSchema, { maxSlippageBps: badSlip }).ok).toBe(false);
    }
    for (const badUsd of [0, -100, Number.NaN, Number.POSITIVE_INFINITY, 1e12, "500"]) {
      expect(parseWire(AdminPatchSchema, { maxOrderUsd: badUsd }).ok).toBe(false);
      expect(parseWire(AdminPatchSchema, { walletDailyUsd: badUsd }).ok).toBe(false);
      expect(parseWire(AdminPatchSchema, { perpsMaxNotionalUsd: badUsd }).ok).toBe(false);
    }
    for (const badLev of [0, 0.5, 101, -5, Number.NaN]) {
      expect(parseWire(AdminPatchSchema, { perpsMaxLeverage: badLev }).ok).toBe(false);
    }
    for (const badLamports of ["0", "-10", "0123", "12.5", "abc", 1000, "1".repeat(25)]) {
      expect(parseWire(AdminPatchSchema, { koraMaxLamports: badLamports }).ok).toBe(false);
      expect(parseWire(AdminPatchSchema, { koraDailyLamports: badLamports }).ok).toBe(false);
      expect(parseWire(AdminPatchSchema, { koraPerWalletDailyLamports: badLamports }).ok).toBe(
        false,
      );
    }
    expect(parseWire(AdminPatchSchema, { koraMaxLamports: "5000000" }).ok).toBe(true);
  });

  it("normalizes source lists and maintenanceBanner, and refuses unknown keys", () => {
    const normalized = parseWire(AdminPatchSchema, {
      pausedSources: ["  Jupiter ", "OKX", "jupiter"],
      perpsAllowedVenues: ["Pacifica", "pacifica", "phoenix"],
      maintenanceBanner: "   Maintenance window   ",
    });
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.value.pausedSources).toEqual(["jupiter", "okx"]);
      expect(normalized.value.perpsAllowedVenues).toEqual(["pacifica", "phoenix"]);
      expect(normalized.value.maintenanceBanner).toBe("Maintenance window");
    }

    const blankBanner = parseWire(AdminPatchSchema, { maintenanceBanner: "   " });
    expect(blankBanner.ok).toBe(true);
    if (blankBanner.ok) expect(blankBanner.value.maintenanceBanner).toBeNull();

    expect(
      parseWire(AdminPatchSchema, { maintenanceBanner: "a".repeat(ADMIN_MAX_BANNER_LENGTH + 1) })
        .ok,
    ).toBe(false);
    expect(parseWire(AdminPatchSchema, { pausedSources: ["bad source!"] }).ok).toBe(false);
    expect(parseWire(AdminPatchSchema, { unknownField: true }).ok).toBe(false);
    expect(parseWire(AdminPolicyRulesSchema, { ...VALID_RULES, extra: 1 }).ok).toBe(false);
  });

  it("validates toggle source and orders pause requests", () => {
    expect(
      parseWire(AdminToggleSourceRequestSchema, { id: "Jupiter", kind: "spot", paused: true }),
    ).toEqual({ ok: true, value: { id: "jupiter", kind: "spot", paused: true } });
    expect(
      parseWire(AdminToggleSourceRequestSchema, { id: "pacifica", kind: "perps", paused: false }),
    ).toEqual({ ok: true, value: { id: "pacifica", kind: "perps", paused: false } });
    expect(
      parseWire(AdminToggleSourceRequestSchema, { id: "jupiter", kind: "other", paused: true }).ok,
    ).toBe(false);
    expect(
      parseWire(AdminToggleSourceRequestSchema, { id: "", kind: "spot", paused: true }).ok,
    ).toBe(false);

    expect(parseWire(AdminOrdersPauseRequestSchema, { paused: true })).toEqual({
      ok: true,
      value: { paused: true },
    });
    expect(parseWire(AdminOrdersPauseRequestSchema, { paused: "yes" }).ok).toBe(false);
  });

  it("enforces envKeys contain only uppercase env variable names, never secret values", () => {
    const validItem = {
      id: "jupiter",
      name: "Jupiter",
      category: "spot_aggregator" as const,
      kind: "aggregator",
      authStatus: "configured" as const,
      active: true,
      paused: false,
      envKeys: ["JUPITER_API_KEY"],
      notes: "Solana spot aggregator",
      metrics: { ok: 42, errors: 1, avgMs: 118.4 },
    };
    expect(parseWire(AdminIntegrationItemSchema, validItem).ok).toBe(true);
    expect(
      parseWire(AdminIntegrationItemSchema, {
        ...validItem,
        envKeys: ["https://secret.rpc.example/key"],
      }).ok,
    ).toBe(false);
    expect(
      parseWire(AdminIntegrationItemSchema, {
        ...validItem,
        envKeys: ["secret_value_lowercase"],
      }).ok,
    ).toBe(false);
  });

  it("round-trips a full AdminSnapshot through encode and decode", () => {
    const snapshot: AdminSnapshot = {
      generatedAt: unixMs(1_760_000_000_000),
      uptimeSec: 3600,
      rules: VALID_RULES,
      defaults: { ...VALID_RULES, ordersPaused: false, pausedSources: [], maintenanceBanner: null },
      overrides: ["pausedSources", "maintenanceBanner"],
      integrations: [
        {
          id: "jupiter",
          name: "Jupiter",
          category: "spot_aggregator",
          kind: "aggregator",
          authStatus: "configured",
          active: true,
          paused: true,
          envKeys: ["JUPITER_API_KEY"],
          notes: "Atomic swap aggregator",
          metrics: { ok: 120, errors: 2, avgMs: 95.5 },
        },
        {
          id: "coingecko",
          name: "CoinGecko API",
          category: "infrastructure",
          kind: "market_data",
          authStatus: "keyless",
          active: true,
          paused: false,
          envKeys: ["COINGECKO_API_KEY", "COINGECKO_PLAN"],
          notes: "Reference prices and market data",
          metrics: null,
        },
      ],
      system: {
        nodeEnv: "production",
        internalTokenConfigured: true,
        orderStoreMode: "durable",
        rateLimitStoreMode: "memory",
        rpcEndpointCount: 2,
        coingeckoTier: "demo",
        totalOrders: 15,
        activeOrders: 1,
      },
      audit: [
        {
          id: "adm_1760000000000_1",
          at: unixMs(1_760_000_000_000),
          actor: "127.0.0.1",
          action: "pause_spot_source",
          changes: [{ field: "pausedSources", before: [], after: ["jupiter"] }],
        },
      ],
    };

    const wire = encode(AdminSnapshotSchema, snapshot);
    const decoded = decode(AdminSnapshotSchema, wire);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.value).toEqual(snapshot);
    expect(ADMIN_AUDIT_MAX_ENTRIES).toBe(200);
  });
});
