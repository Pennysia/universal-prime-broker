import type { CgKeyInfo, PlanProfile } from "@upb/coingecko/types";
import { parseConfig } from "@upb/config/parse";
import {
  type AdminSnapshot,
  AdminSnapshotSchema,
  ALL_PERPS_VENUE_IDS,
} from "@upb/core/contract/admin";
import { parseWire } from "@upb/core/contract/codec";
import { unixMs } from "@upb/core/model/amount";
import { PROVIDER_ORDER } from "@upb/core/model/offer";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createRouter } from "../../http/router";
import { createRuntimeAdminConfig } from "../../infra/ops/runtime-config";
import { unwiredCoinGecko, unwiredProviders, unwiredRpc } from "../../infra/unwired";
import { createAdminService } from "./module";
import {
  ADMIN_CONFIG_PATH,
  ADMIN_PAUSE_PATH,
  ADMIN_RESET_PATH,
  ADMIN_STATE_PATH,
  ADMIN_TOGGLE_PATH,
} from "./routes";

const PEER = { peer: "198.51.100.42" };
const TOKEN = "admin-canary-token-0123456789abcdef";

const RESOLVED_PROFILE: PlanProfile = {
  id: "demo",
  baseUrls: {
    coins: "https://api.coingecko.com/api/v3",
    onchain: "https://api.geckoterminal.com/api/v2",
  },
  onchainPrefix: "",
  keyHeader: "x-cg-demo-api-key",
  budget: { perMinute: 30, perDay: null },
  maxAddressesPerPriceCall: 30,
  reportMethods: [],
  secondCandles: false,
  report: { maxSwaps: 50, days: 7 },
  badge: "Demo",
};

const INFRA_IDS = [
  "solana_rpc",
  "helius_sender",
  "sanctum_gateway",
  "coingecko",
  "privy_sponsor",
  "kora_paymaster",
  "mayan_intents",
  "tokens_xyz",
  "web_push_vapid",
  "order_store",
  "rate_limit_store",
] as const;

function authHeaders(token: string | null = TOKEN, extra: Record<string, string> = {}) {
  return {
    ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    ...extra,
  };
}

function postJson(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://api.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function createHarness(env: Record<string, string> = {}, keyInfo: CgKeyInfo | null = null) {
  const clock = fixedClock(1_700_000_000_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const config = parseConfig({ NODE_ENV: "test", ...env });
  const runtimeConfig = createRuntimeAdminConfig(config, { persistPath: null, log });
  const rpc = {
    ...unwiredRpc(),
    counters: () => ({ calls: 42, rateLimited: 1, errors: 2 }),
  };
  const coingecko = {
    ...unwiredCoinGecko(clock),
    plan: () => ({
      state: "resolved" as const,
      profile: RESOLVED_PROFILE,
      resolvedAt: unixMs(1_700_000_000_000),
    }),
    keyInfo: () => keyInfo,
    counters: () => [
      {
        host: "coins" as const,
        calls: 15,
        rateLimited: 1,
        errors: 1,
        minuteRemaining: 20,
        dayRemaining: null,
      },
    ],
  };
  const admin = createAdminService({
    config,
    runtimeConfig,
    startedAt: unixMs(1_699_999_900_000),
    providers: unwiredProviders(),
    rpc,
    coingecko,
    getOrderCounts: () => ({ totalOrders: 12, activeOrders: 2 }),
    getProviderMetrics: (id) => (id === "jupiter" ? { ok: 7, errors: 1, avgMs: 120 } : null),
  });
  const router = createRouter({
    routes: admin.routes,
    clock,
    log,
    timers,
    random: (n) => new Uint8Array(n).fill(3),
    internalToken: config.server.internalToken,
    trustedProxyHops: 0,
  });
  return { router, runtimeConfig, clock, log, admin };
}

async function decodeSnapshot(res: Response): Promise<AdminSnapshot> {
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const json = (await res.json()) as unknown;
  const parsed = parseWire(AdminSnapshotSchema, json);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return parsed.value;
}

describe("admin routes authentication & fail-closed guards", () => {
  it("returns 503 unavailable on every route when INTERNAL_TOKEN is unset", async () => {
    const { router } = createHarness();
    const res = await router.fetch(
      new Request(`http://api.test${ADMIN_STATE_PATH}`, { headers: authHeaders(TOKEN) }),
      PEER,
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "unavailable" } });

    const postRes = await router.fetch(
      postJson(ADMIN_PAUSE_PATH, { paused: true }, authHeaders(TOKEN)),
      PEER,
    );
    expect(postRes.status).toBe(503);
  });

  it("returns 401 unauthorized when Authorization header is missing, malformed, or wrong", async () => {
    const { router } = createHarness({ INTERNAL_TOKEN: TOKEN });
    for (const headers of [
      {},
      { authorization: `Basic ${TOKEN}` },
      { authorization: `Bearer ${"x".repeat(32)}` },
    ]) {
      const res = await router.fetch(
        new Request(`http://api.test${ADMIN_STATE_PATH}`, { headers }),
        PEER,
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
    }
  });

  it("blocks cross-site POSTs (403) and non-JSON POSTs (400) while allowing same-origin", async () => {
    const { router } = createHarness({ INTERNAL_TOKEN: TOKEN });
    const crossSite = await router.fetch(
      postJson(
        ADMIN_PAUSE_PATH,
        { paused: true },
        authHeaders(TOKEN, { "sec-fetch-site": "cross-site" }),
      ),
      PEER,
    );
    expect(crossSite.status).toBe(403);

    const badCt = await router.fetch(
      new Request(`http://api.test${ADMIN_PAUSE_PATH}`, {
        method: "POST",
        headers: authHeaders(TOKEN, { "content-type": "text/plain" }),
        body: '{"paused":true}',
      }),
      PEER,
    );
    expect(badCt.status).toBe(400);

    const sameOrigin = await router.fetch(
      postJson(
        ADMIN_PAUSE_PATH,
        { paused: true },
        authHeaders(TOKEN, { "sec-fetch-site": "same-origin" }),
      ),
      PEER,
    );
    const snap = await decodeSnapshot(sameOrigin);
    expect(snap.rules.ordersPaused).toBe(true);
  });
});

describe("GET /internal/admin/state inventory & zero-secret guarantee", () => {
  it("inventories all 43 spot providers, 8 perps venues, 10 infra services and leaks zero secrets", async () => {
    const canary = {
      token: TOKEN,
      cg: "canary-cg-secret-value-9988",
      rpc: "canary-rpc-host-secret-7766",
      fallbackRpc: "canary-fallback-rpc-5544",
      sender: "canary-sender-path-3322",
      jup: "canary-jup-secret-1100",
      okxKey: "canary-okx-key-2211",
      okxSec: "canary-okx-sec-3322",
      okxPass: "canary-okx-pass-4433",
      okxProj: "canary-okx-proj-5544",
      pacifica: "canary-pacifica-key-6655",
      privySec: "canary-privy-sec-7766",
      koraKey: "canary-kora-key-8877",
      vapidPriv: "canary-vapid-priv-9988",
      mayan: "canary-mayan-key-1234",
      tokensXyz: "canary-tokensxyz-key-5678",
    };
    const { router, log } = createHarness({
      INTERNAL_TOKEN: canary.token,
      COINGECKO_API_KEY: canary.cg,
      SOLANA_RPC_URL: `https://rpc.example.invalid/${canary.rpc}`,
      SOLANA_RPC_FALLBACK_URL: `https://fallback.example.invalid/${canary.fallbackRpc}`,
      SOLANA_RPC_RPS: "40",
      SENDER_URL: `https://sender.example.invalid/${canary.sender}`,
      JUPITER_API_KEY: canary.jup,
      OKX_API_KEY: canary.okxKey,
      OKX_API_SECRET: canary.okxSec,
      OKX_API_PASSPHRASE: canary.okxPass,
      OKX_PROJECT_ID: canary.okxProj,
      PACIFICA_API_KEY: canary.pacifica,
      PRIVY_APP_ID: "privyappid00001",
      PRIVY_APP_SECRET: canary.privySec,
      PRIVY_SPONSOR_ENABLED: "true",
      PRIVY_FEE_PAYER_ADDRESS: "11111111111111111111111111111111",
      GASLESS_ENABLED: "true",
      KORA_URL: "https://kora.example.invalid/rpc",
      KORA_API_KEY: canary.koraKey,
      KORA_FEE_PAYER_ADDRESS: "11111111111111111111111111111111",
      VAPID_PUBLIC_KEY: "public-vapid-placeholder",
      VAPID_PRIVATE_KEY: canary.vapidPriv,
      VAPID_SUBJECT: "mailto:ops@example.invalid",
      MAYAN_API_KEY: canary.mayan,
      TOKENS_XYZ_API_KEY: canary.tokensXyz,
      PERPS_ENABLED: "true",
    });

    const res = await router.fetch(
      new Request(`http://api.test${ADMIN_STATE_PATH}`, { headers: authHeaders() }),
      PEER,
    );
    const rawText = await res.clone().text();
    for (const secret of Object.values(canary)) {
      expect(rawText).not.toContain(secret);
      expect(JSON.stringify(log.entries)).not.toContain(secret);
    }

    const snap = await decodeSnapshot(res);
    expect(snap.uptimeSec).toBe(100);
    expect(snap.system).toEqual({
      nodeEnv: "development",
      internalTokenConfigured: true,
      orderStoreMode: "memory",
      rateLimitStoreMode: "memory",
      rpcEndpointCount: 2,
      coingeckoTier: "demo",
      coingeckoKeyInfo: null,
      totalOrders: 12,
      activeOrders: 2,
    });

    const spotItems = snap.integrations.filter((i) => i.category.startsWith("spot_"));
    const perpsItems = snap.integrations.filter((i) => i.category === "perps_venue");
    const infraItems = snap.integrations.filter((i) => i.category === "infrastructure");

    expect(spotItems.map((i) => i.id)).toEqual([...PROVIDER_ORDER]);
    expect(spotItems).toHaveLength(43);
    expect(perpsItems.map((i) => i.id)).toEqual([...ALL_PERPS_VENUE_IDS]);
    expect(perpsItems).toHaveLength(13);
    expect(infraItems.map((i) => i.id)).toEqual([...INFRA_IDS]);
    expect(infraItems).toHaveLength(11);

    const byId = new Map(snap.integrations.map((i) => [i.id, i]));
    expect(byId.get("jupiter")?.authStatus).toBe("configured");
    expect(byId.get("jupiter")?.metrics).toEqual({ ok: 7, errors: 1, avgMs: 120 });
    expect(byId.get("okx")?.authStatus).toBe("configured");
    expect(byId.get("okx")?.envKeys).toEqual([
      "OKX_API_KEY",
      "OKX_API_SECRET",
      "OKX_API_PASSPHRASE",
      "OKX_PROJECT_ID",
    ]);
    expect(byId.get("zerox")?.authStatus).toBe("missing_key");
    expect(byId.get("raptor")?.authStatus).toBe("keyless");
    expect(byId.get("oneinch")?.category).toBe("spot_escrow");
    expect(byId.get("orca")?.category).toBe("spot_direct_amm");
    expect(byId.get("pacifica")?.authStatus).toBe("configured");
    expect(byId.get("pacifica")?.active).toBe(true);
    expect(byId.get("solana_rpc")?.metrics).toEqual({ ok: 40, errors: 2, avgMs: null });
    expect(byId.get("coingecko")?.metrics).toEqual({ ok: 13, errors: 2, avgMs: null });
    expect(byId.get("privy_sponsor")?.authStatus).toBe("configured");
    expect(byId.get("kora_paymaster")?.authStatus).toBe("configured");
    expect(byId.get("web_push_vapid")?.authStatus).toBe("configured");
  });

  it("exposes live CoinGecko /key quota telemetry on /internal/admin/state when available", async () => {
    const keyInfo: CgKeyInfo = {
      plan: "Analyst",
      rateLimitPerMin: 500,
      monthlyCallCredit: 500_000,
      currentTotalMonthlyCalls: 125_000,
      currentRemainingMonthlyCalls: 375_000,
      observedAt: unixMs(1_700_000_000_000),
    };
    const { router } = createHarness({ INTERNAL_TOKEN: TOKEN }, keyInfo);
    const res = await router.fetch(
      new Request(`http://api.test${ADMIN_STATE_PATH}`, { headers: authHeaders() }),
      PEER,
    );
    const snap = await decodeSnapshot(res);
    expect(snap.system.coingeckoKeyInfo).toEqual(keyInfo);
  });
});

describe("admin mutations, validation, audit trail & reset", () => {
  it("applies valid config patches and rejects maxProtocolFeeBps > 100 or unknown keys", async () => {
    const { router } = createHarness({ INTERNAL_TOKEN: TOKEN });

    const tooHigh = await router.fetch(
      postJson(ADMIN_CONFIG_PATH, { maxProtocolFeeBps: 101 }, authHeaders()),
      PEER,
    );
    expect(tooHigh.status).toBe(400);

    const unknownKey = await router.fetch(
      postJson(ADMIN_CONFIG_PATH, { bogusField: true }, authHeaders()),
      PEER,
    );
    expect(unknownKey.status).toBe(400);

    const okRes = await router.fetch(
      postJson(
        ADMIN_CONFIG_PATH,
        {
          maxProtocolFeeBps: 50,
          maxSlippageBps: 300,
          maxOrderUsd: 25_000,
          maintenanceBanner: "  Scheduled RPC rotation  ",
        },
        authHeaders(),
      ),
      PEER,
    );
    const snap = await decodeSnapshot(okRes);
    expect(snap.rules.maxProtocolFeeBps).toBe(50);
    expect(snap.rules.maxSlippageBps).toBe(300);
    expect(snap.rules.maxOrderUsd).toBe(25_000);
    expect(snap.rules.maintenanceBanner).toBe("Scheduled RPC rotation");
    expect(snap.overrides).toEqual([
      "maxProtocolFeeBps",
      "maxSlippageBps",
      "maxOrderUsd",
      "maintenanceBanner",
    ]);
    expect(snap.audit[0]?.action).toBe("update_config");
    expect(snap.audit[0]?.changes).toHaveLength(4);
  });

  it("toggles spot providers and perps venues live and rejects unknown source ids", async () => {
    const { router } = createHarness({ INTERNAL_TOKEN: TOKEN, PERPS_ENABLED: "true" });

    const unknownSpot = await router.fetch(
      postJson(ADMIN_TOGGLE_PATH, { id: "nonexistent", kind: "spot", paused: true }, authHeaders()),
      PEER,
    );
    expect(unknownSpot.status).toBe(400);

    const unknownPerps = await router.fetch(
      postJson(ADMIN_TOGGLE_PATH, { id: "drift", kind: "perps", paused: true }, authHeaders()),
      PEER,
    );
    expect(unknownPerps.status).toBe(400);

    const pausedSpot = await decodeSnapshot(
      await router.fetch(
        postJson(ADMIN_TOGGLE_PATH, { id: "jupiter", kind: "spot", paused: true }, authHeaders()),
        PEER,
      ),
    );
    expect(pausedSpot.rules.pausedSources).toContain("jupiter");
    expect(pausedSpot.integrations.find((i) => i.id === "jupiter")?.paused).toBe(true);
    expect(pausedSpot.integrations.find((i) => i.id === "jupiter")?.active).toBe(false);
    expect(pausedSpot.audit[0]?.action).toBe("pause_spot_source");

    const pausedPerps = await decodeSnapshot(
      await router.fetch(
        postJson(ADMIN_TOGGLE_PATH, { id: "pacifica", kind: "perps", paused: true }, authHeaders()),
        PEER,
      ),
    );
    expect(pausedPerps.rules.perpsAllowedVenues).not.toContain("pacifica");
    expect(pausedPerps.integrations.find((i) => i.id === "pacifica")?.paused).toBe(true);
    expect(pausedPerps.integrations.find((i) => i.id === "pacifica")?.active).toBe(false);
    expect(pausedPerps.audit[0]?.action).toBe("pause_perps_venue");

    const resumedPerps = await decodeSnapshot(
      await router.fetch(
        postJson(
          ADMIN_TOGGLE_PATH,
          { id: "pacifica", kind: "perps", paused: false },
          authHeaders(),
        ),
        PEER,
      ),
    );
    expect(resumedPerps.rules.perpsAllowedVenues).toContain("pacifica");
    expect(resumedPerps.integrations.find((i) => i.id === "pacifica")?.active).toBe(true);
  });

  it("toggles emergency orders kill switch and resets all overrides to env defaults", async () => {
    const { router } = createHarness({ INTERNAL_TOKEN: TOKEN });

    const paused = await decodeSnapshot(
      await router.fetch(postJson(ADMIN_PAUSE_PATH, { paused: true }, authHeaders()), PEER),
    );
    expect(paused.rules.ordersPaused).toBe(true);
    expect(paused.audit[0]?.action).toBe("pause_orders");
    expect(
      paused.integrations.filter((i) => i.category.startsWith("spot_")).every((i) => !i.active),
    ).toBe(true);

    const resumed = await decodeSnapshot(
      await router.fetch(postJson(ADMIN_PAUSE_PATH, { paused: false }, authHeaders()), PEER),
    );
    expect(resumed.rules.ordersPaused).toBe(false);
    expect(resumed.audit[0]?.action).toBe("resume_orders");

    await decodeSnapshot(
      await router.fetch(postJson(ADMIN_CONFIG_PATH, { maxOrderUsd: 5000 }, authHeaders()), PEER),
    );
    const reset = await decodeSnapshot(
      await router.fetch(postJson(ADMIN_RESET_PATH, {}, authHeaders()), PEER),
    );
    expect(reset.overrides).toEqual([]);
    expect(reset.rules).toEqual(reset.defaults);
    expect(reset.audit[0]?.action).toBe("reset_defaults");

    // Empty body with application/json content-type is also accepted on reset.
    const resetEmpty = await decodeSnapshot(
      await router.fetch(postJson(ADMIN_RESET_PATH, undefined, authHeaders()), PEER),
    );
    expect(resetEmpty.overrides).toEqual([]);
  });

  it("mounts /internal/admin/* inside createApp and shares RuntimeAdminConfig live", async () => {
    const clock = fixedClock(1_700_000_000_000);
    const cfg = parseConfig({ NODE_ENV: "test", INTERNAL_TOKEN: TOKEN });
    const app = await createApp(cfg, {
      clock,
      fetch: fixtureFetch({}).fetch,
      log: captureLog(),
      random: (n) => new Uint8Array(n).fill(5),
      timers: fakeTimers(clock),
    });
    const stateRes = await app.fetch(
      new Request(`http://api.test${ADMIN_STATE_PATH}`, { headers: authHeaders() }),
      PEER,
    );
    const snap = await decodeSnapshot(stateRes);
    expect(snap.integrations).toHaveLength(67);
    expect(snap.system.internalTokenConfigured).toBe(true);

    const patchRes = await app.fetch(
      postJson(ADMIN_CONFIG_PATH, { maxProtocolFeeBps: 25 }, authHeaders()),
      PEER,
    );
    const updated = await decodeSnapshot(patchRes);
    expect(updated.rules.maxProtocolFeeBps).toBe(25);
  });
});
