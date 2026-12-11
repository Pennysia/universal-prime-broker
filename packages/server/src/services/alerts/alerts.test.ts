import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { priceE18FromDecimal } from "@upb/core/decimal";
import { mint, type PriceE18, unixMs } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { jsonPost, routeHarness, TEST_ORIGIN } from "../../http/testing";
import { evaluateAlerts } from "./evaluate";
import { encryptPushPayload, sendWebPush } from "./push";
import { createAlertRoutes } from "./routes";
import { AlertStore } from "./store";
import {
  buildVapidAuthHeader,
  generateVapidConfig,
  loadVapidConfig,
  validatePushEndpoint,
  validatePushKeys,
} from "./vapid";

const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const PUSH_ENDPOINT = "https://fcm.googleapis.com/fcm/send/example-token-123";
const OTHER_ENDPOINT = "https://updates.push.services.mozilla.com/wpush/v2/other-token";

function makeSubscriberKeys(): { p256dh: string; auth: string } {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
}

function price(decimal: string): PriceE18 {
  const res = priceE18FromDecimal(decimal);
  if (!res.ok) throw new Error(`bad test price: ${decimal}`);
  return res.value;
}

function observedPrice(
  decimal: string,
  observedAt: number | null,
  fetchedAt: number,
): Observed<PriceE18> {
  return {
    value: price(decimal),
    source: { id: "coingecko", endpoint: "simple/price" },
    observedAt: observedAt === null ? null : unixMs(observedAt),
    fetchedAt: unixMs(fetchedAt),
  };
}

describe("alerts/vapid", () => {
  it("signs a VAPID ES256 JWT verifiable with node:crypto verify()", () => {
    const vapid = generateVapidConfig("mailto:alerts@example.com");
    const now = unixMs(1_760_000_000_000);
    const { authorization, jwt, audience, exp } = buildVapidAuthHeader(
      vapid,
      PUSH_ENDPOINT,
      now,
      3_600,
    );

    expect(audience).toBe("https://fcm.googleapis.com");
    expect(exp).toBe(Math.floor(now / 1_000) + 3_600);
    expect(authorization).toBe(`vapid t=${jwt}, k=${vapid.publicKey}`);

    const parts = jwt.split(".");
    expect(parts).toHaveLength(3);
    const [headB64 = "", payloadB64 = "", sigB64 = ""] = parts;
    const header = JSON.parse(Buffer.from(headB64, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    expect(header).toEqual({ typ: "JWT", alg: "ES256" });
    expect(payload).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: Math.floor(now / 1_000) + 3_600,
      sub: "mailto:alerts@example.com",
    });

    const pubBytes = Buffer.from(vapid.publicKey, "base64url");
    const publicKey = createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: pubBytes.subarray(1, 33).toString("base64url"),
        y: pubBytes.subarray(33, 65).toString("base64url"),
      },
      format: "jwk",
    });

    const sigBytes = Buffer.from(sigB64, "base64url");
    expect(sigBytes.length).toBe(64);
    const valid = verify(
      "sha256",
      Buffer.from(`${headB64}.${payloadB64}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      sigBytes,
    );
    expect(valid).toBe(true);
  });

  it("fails closed when VAPID keys are mismatched or subject is invalid", () => {
    const a = generateVapidConfig("mailto:alerts@example.com");
    const b = createECDH("prime256v1");
    b.generateKeys();
    expect(
      loadVapidConfig({
        publicKey: a.publicKey,
        privateKey: b.getPrivateKey().toString("base64url"),
        subject: "mailto:alerts@example.com",
      }),
    ).toBeNull();
    expect(
      loadVapidConfig({
        publicKey: a.publicKey,
        privateKey: b.getPrivateKey().toString("base64url"),
        subject: "http://insecure.example.com",
      }),
    ).toBeNull();
  });

  it("rejects non-HTTPS and SSRF-dangerous endpoints", () => {
    const badEndpoints = [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://localhost/push",
      "https://sub.localhost/push",
      "https://metadata.internal/latest",
      "https://printer.local/push",
      "https://127.0.0.1/push",
      "https://10.0.0.1/push",
      "https://172.16.0.5/push",
      "https://192.168.1.10/push",
      "https://169.254.169.254/latest/meta-data/",
      "https://[::1]/push",
      "https://[fe80::1]/push",
      "https://[fc00::1]/push",
      "https://[::ffff:127.0.0.1]/push",
      "https://user:pass@fcm.googleapis.com/push",
      "https://fcm.googleapis.com:8443/push",
      "https://2130706433/push",
      "not-a-url",
    ];
    for (const url of badEndpoints) {
      expect(validatePushEndpoint(url).ok, `expected rejection for ${url}`).toBe(false);
    }
    expect(validatePushEndpoint(PUSH_ENDPOINT).ok).toBe(true);
    expect(validatePushEndpoint(OTHER_ENDPOINT).ok).toBe(true);
  });

  it("validates push keys, encrypts RFC 8291 payloads, and sends via injected fetch", async () => {
    const keys = makeSubscriberKeys();
    expect(validatePushKeys(keys.p256dh, keys.auth).ok).toBe(true);
    expect(validatePushKeys("not-a-key", keys.auth).ok).toBe(false);

    const encrypted = encryptPushPayload(Buffer.from('{"title":"SOL"}'), keys.p256dh, keys.auth);
    expect(encrypted.readUInt32BE(16)).toBe(4_096);
    expect(encrypted.readUInt8(20)).toBe(65);
    expect(encrypted.length).toBeGreaterThan(86 + 16);

    const vapid = generateVapidConfig("https://example.com");
    let capturedAuth = "";
    const res = await sendWebPush(
      { endpoint: PUSH_ENDPOINT, ...keys },
      { title: "SOL hit $150" },
      {
        vapid,
        now: unixMs(1_760_000_000_000),
        fetchFn: async (_url, init) => {
          const headers = init?.headers as Record<string, string>;
          capturedAuth = headers["authorization"] ?? "";
          return new Response(null, { status: 201 });
        },
      },
    );
    expect(res).toEqual({ ok: true, status: 201 });
    expect(capturedAuth.startsWith("vapid t=")).toBe(true);
  });
});

describe("alerts/evaluate & store", () => {
  it("evaluates above/below thresholds and fails closed on missing, undated, or stale prices", () => {
    const store = new AlertStore();
    const keys = makeSubscriberKeys();
    const now = unixMs(1_760_000_100_000);

    const above = store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceE18: price("150"),
        endpoint: PUSH_ENDPOINT,
        ...keys,
      },
      now,
    );
    const below = store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "below",
        targetPriceE18: price("100"),
        endpoint: PUSH_ENDPOINT,
        ...keys,
      },
      now,
    );
    expect(above.ok && below.ok).toBe(true);
    const alerts = store.listActive();

    // Exact crossing above triggers only the "above" alert
    const hitAbove = evaluateAlerts(
      alerts,
      new Map([[SOL_MINT, observedPrice("150.25", now - 5_000, now)]]),
      now,
    );
    expect(hitAbove).toHaveLength(1);
    expect(hitAbove[0]?.alert.direction).toBe("above");
    expect(hitAbove[0]?.observedPriceUsd).toBe("150.25");

    // Missing price fails closed
    expect(evaluateAlerts(alerts, new Map(), now)).toEqual([]);
    expect(evaluateAlerts(alerts, new Map([[SOL_MINT, null]]), now)).toEqual([]);

    // Unknown observedAt fails closed
    expect(
      evaluateAlerts(alerts, new Map([[SOL_MINT, observedPrice("200", null, now)]]), now),
    ).toEqual([]);

    // Stale price (> 60s) fails closed
    expect(
      evaluateAlerts(alerts, new Map([[SOL_MINT, observedPrice("200", now - 61_000, now)]]), now),
    ).toEqual([]);

    // Future-skewed price (> 30s ahead) fails closed
    expect(
      evaluateAlerts(alerts, new Map([[SOL_MINT, observedPrice("200", now + 40_000, now)]]), now),
    ).toEqual([]);
  });

  it("enforces per-endpoint alert caps and post-trigger cooldowns", () => {
    const store = new AlertStore({ maxAlertsPerEndpoint: 2, cooldownMs: 60_000 });
    const keys = makeSubscriberKeys();
    const t0 = unixMs(1_760_000_000_000);

    const a1 = store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceE18: price("150"),
        endpoint: PUSH_ENDPOINT,
        ...keys,
      },
      t0,
    );
    const a2 = store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "below",
        targetPriceE18: price("90"),
        endpoint: PUSH_ENDPOINT,
        ...keys,
      },
      t0,
    );
    const a3 = store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceE18: price("200"),
        endpoint: PUSH_ENDPOINT,
        ...keys,
      },
      t0,
    );
    expect(a1.ok).toBe(true);
    expect(a2.ok).toBe(true);
    expect(a3).toEqual({ ok: false, reason: "endpoint_cap" });

    if (!a1.ok) throw new Error("expected a1");
    store.markTriggered(a1.alert.id, unixMs(t0 + 1_000), "151");

    // Immediate re-arm on same (endpoint, mint, direction) blocked by cooldown
    const duringCooldown = store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceE18: price("180"),
        endpoint: PUSH_ENDPOINT,
        ...keys,
      },
      unixMs(t0 + 30_000),
    );
    expect(duringCooldown).toEqual({ ok: false, reason: "cooldown" });

    // After cooldown expires, creation succeeds again
    const afterCooldown = store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceE18: price("180"),
        endpoint: PUSH_ENDPOINT,
        ...keys,
      },
      unixMs(t0 + 62_000),
    );
    expect(afterCooldown.ok).toBe(true);
  });
});

describe("alerts/routes", () => {
  function setup(vapidEnabled = true) {
    const clock = fixedClock(1_760_000_000_000);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const store = new AlertStore({ maxAlertsPerEndpoint: 2 });
    const vapid = vapidEnabled ? generateVapidConfig("mailto:alerts@example.com") : null;
    const routes = createAlertRoutes({ store, vapid });
    const app = routeHarness(routes, { clock, log, timers });
    return { app, store, vapid };
  }

  it("returns public VAPID key when configured and { enabled: false } when disabled", async () => {
    const enabled = setup(true);
    const res1 = await enabled.app.fetch("/api/v1/alerts/vapid");
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ enabled: true, publicKey: enabled.vapid?.publicKey });

    const disabled = setup(false);
    const res2 = await disabled.app.fetch("/api/v1/alerts/vapid");
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({ enabled: false });

    const keys = makeSubscriberKeys();
    const blockedCreate = await disabled.app.fetch(
      jsonPost("/api/v1/alerts", {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceUsd: "180",
        endpoint: PUSH_ENDPOINT,
        ...keys,
      }),
    );
    expect(blockedCreate.status).toBe(503);
  });

  it("creates, lists, and authenticates deletion of alerts while blocking SSRF endpoints", async () => {
    const { app } = setup(true);
    const keys = makeSubscriberKeys();

    // SSRF endpoint rejected with 400
    const ssrf = await app.fetch(
      jsonPost("/api/v1/alerts", {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceUsd: "180",
        endpoint: "https://169.254.169.254/latest/meta-data/",
        ...keys,
      }),
    );
    expect(ssrf.status).toBe(400);

    // Valid alert created
    const createdRes = await app.fetch(
      jsonPost("/api/v1/alerts", {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceUsd: "180.5",
        endpoint: PUSH_ENDPOINT,
        ...keys,
      }),
    );
    expect(createdRes.status).toBe(201);
    const createdBody = (await createdRes.json()) as {
      alert: { id: string; targetPriceUsd: string };
    };
    expect(createdBody.alert.targetPriceUsd).toBe("180.5");
    // Wire view must not expose endpoint or push keys
    expect("endpoint" in createdBody.alert).toBe(false);

    // List active alerts for matching endpoint
    const listRes = await app.fetch(`/api/v1/alerts?endpoint=${encodeURIComponent(PUSH_ENDPOINT)}`);
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { alerts: { id: string }[] };
    expect(listBody.alerts.map((a) => a.id)).toEqual([createdBody.alert.id]);

    // Wrong endpoint cannot delete another subscription's alert
    const wrongDelete = await app.fetch(
      new Request(
        `${TEST_ORIGIN}/api/v1/alerts/${createdBody.alert.id}?endpoint=${encodeURIComponent(OTHER_ENDPOINT)}`,
        { method: "DELETE", headers: { "sec-fetch-site": "same-origin" } },
      ),
    );
    expect(wrongDelete.status).toBe(404);

    // Matching endpoint deletes cleanly
    const okDelete = await app.fetch(
      new Request(
        `${TEST_ORIGIN}/api/v1/alerts/${createdBody.alert.id}?endpoint=${encodeURIComponent(PUSH_ENDPOINT)}`,
        { method: "DELETE", headers: { "sec-fetch-site": "same-origin" } },
      ),
    );
    expect(okDelete.status).toBe(200);
    expect(await okDelete.json()).toEqual({ deleted: true, id: createdBody.alert.id });

    // List is now empty
    const listAfter = await app.fetch(
      `/api/v1/alerts?endpoint=${encodeURIComponent(PUSH_ENDPOINT)}`,
    );
    const afterBody = (await listAfter.json()) as { alerts: unknown[] };
    expect(afterBody.alerts).toEqual([]);
  });
});
