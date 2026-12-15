import { createECDH, createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { secret } from "@upb/config/secret";
import { priceE18FromDecimal } from "@upb/core/decimal";
import { mint, type PriceE18, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, routeHarness, TEST_ORIGIN } from "../../http/testing";
import {
  COINGECKO_WEBHOOK_PATH,
  type CoinGeckoWebhookResponse,
  createBoundedDedupeSet,
  createCoinGeckoWebhookRoutes,
  verifyCoinGeckoSignature,
} from "./coingecko-webhook";
import { AlertStore } from "./store";
import { generateVapidConfig } from "./vapid";

const NOW = unixMs(1_797_100_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const JUP_MINT = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const TEST_WEBHOOK_SECRET = "test-webhook-signing-material-0123456789";
const PUSH_ENDPOINT_A = "https://fcm.googleapis.com/fcm/send/sub-a-token";
const PUSH_ENDPOINT_B = "https://updates.push.services.mozilla.com/wpush/v2/sub-b-token";

function makeKeys(): { p256dh: string; auth: string } {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
}

function price(decimal: string): PriceE18 {
  const res = priceE18FromDecimal(decimal);
  if (!res.ok) throw new Error(`invalid test price: ${decimal}`);
  return res.value;
}

function sign(rawBody: string, secretValue = TEST_WEBHOOK_SECRET, prefix = ""): string {
  const digest = createHmac("sha256", secretValue).update(rawBody, "utf8").digest("hex");
  return `${prefix}${digest}`;
}

function webhookRequest(rawBody: string, headers: Record<string, string> = {}): Request {
  return new Request(`${TEST_ORIGIN}${COINGECKO_WEBHOOK_PATH}`, {
    method: "POST",
    body: rawBody,
    headers: { "content-type": "application/json", ...headers },
  });
}

function setup(
  opts: {
    withSecret?: boolean;
    withVapid?: boolean;
    maxDedupeIds?: number;
    pushStatus?: number;
  } = {},
) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const store = new AlertStore();
  const vapid = opts.withVapid === false ? null : generateVapidConfig("mailto:alerts@example.com");
  const sentEndpoints: string[] = [];

  const routes = createCoinGeckoWebhookRoutes({
    store,
    vapid,
    webhookSecret: opts.withSecret === false ? null : secret(TEST_WEBHOOK_SECRET),
    tokens: REVIEWED_TOKENS,
    ...(opts.maxDedupeIds !== undefined ? { maxDedupeIds: opts.maxDedupeIds } : {}),
    fetch: async (url) => {
      sentEndpoints.push(String(url));
      return new Response(null, { status: opts.pushStatus ?? 201 });
    },
  });

  return {
    app: routeHarness(routes, { clock, log, timers }),
    routes,
    store,
    log,
    sentEndpoints,
  };
}

describe("POST /api/v1/webhooks/coingecko", () => {
  it("declares public access and fails closed with 503 when webhookSecret is unconfigured", async () => {
    const { app, routes, sentEndpoints } = setup({ withSecret: false });
    expect(routes).toHaveLength(1);
    expect(routes[0]?.access).toBe("public");
    expect(routes[0]?.path).toBe(COINGECKO_WEBHOOK_PATH);

    const raw = JSON.stringify({ event: "cg.coin.price.moved", data: { coin_id: "solana" } });
    const res = await app.fetch(webhookRequest(raw, { "x-cg-signature": sign(raw) }));
    expect(res.status).toBe(503);
    expect(await errorCode(res)).toBe("unavailable");
    expect(sentEndpoints).toHaveLength(0);
  });

  it("rejects missing or invalid HMAC-SHA256 signatures with 401 and never logs secrets or signatures", async () => {
    const { app, log, sentEndpoints } = setup();
    const raw = JSON.stringify({ event: "cg.coin.price.moved", data: { coin_id: "solana" } });
    const badSig = "deadbeef".repeat(8);

    const noSig = await app.fetch(webhookRequest(raw));
    expect(noSig.status).toBe(401);
    expect(await errorCode(noSig)).toBe("unauthorized");

    const wrongSig = await app.fetch(webhookRequest(raw, { "x-cg-signature": badSig }));
    expect(wrongSig.status).toBe(401);

    const tampered = await app.fetch(
      webhookRequest(`${raw} `, { "x-cg-signature": sign(raw, TEST_WEBHOOK_SECRET, "sha256=") }),
    );
    expect(tampered.status).toBe(401);

    const shortHex = await app.fetch(webhookRequest(raw, { "x-cg-signature": "sha256=abcd" }));
    expect(shortHex.status).toBe(401);

    expect(sentEndpoints).toHaveLength(0);
    const serializedLogs = JSON.stringify(log.entries);
    expect(serializedLogs).not.toContain(TEST_WEBHOOK_SECRET);
    expect(serializedLogs).not.toContain(badSig);

    // Direct helper check for both raw hex and sha256= prefixed hex
    const bytes = new TextEncoder().encode(raw);
    expect(verifyCoinGeckoSignature(bytes, sign(raw), TEST_WEBHOOK_SECRET)).toBe(true);
    expect(
      verifyCoinGeckoSignature(
        bytes,
        sign(raw, TEST_WEBHOOK_SECRET, "sha256="),
        TEST_WEBHOOK_SECRET,
      ),
    ).toBe(true);
    expect(verifyCoinGeckoSignature(bytes, sign(raw, "other-secret"), TEST_WEBHOOK_SECRET)).toBe(
      false,
    );
  });

  it("returns 400 on invalid JSON or missing event type even when HMAC is valid", async () => {
    const { app } = setup();

    const badJson = "{not-valid-json";
    const r1 = await app.fetch(webhookRequest(badJson, { "x-cg-signature": sign(badJson) }));
    expect(r1.status).toBe(400);
    expect(await errorCode(r1)).toBe("bad_request");

    const noEvent = JSON.stringify({ data: { coin_id: "solana" } });
    const r2 = await app.fetch(webhookRequest(noEvent, { "x-cg-signature": sign(noEvent) }));
    expect(r2.status).toBe(400);
  });

  it("dispatches matched VAPID pushes for supported events, deduplicates endpoints, and deduplicates delivery IDs", async () => {
    const { app, store, sentEndpoints } = setup();
    const keysA = makeKeys();
    const keysB = makeKeys();

    // Subscriber A has two alerts on SOL -> should receive ONE push per SOL webhook
    store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceE18: price("200"),
        endpoint: PUSH_ENDPOINT_A,
        ...keysA,
      },
      NOW,
    );
    store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "below",
        targetPriceE18: price("120"),
        endpoint: PUSH_ENDPOINT_A,
        ...keysA,
      },
      NOW,
    );
    // Subscriber B only watches JUP -> should NOT receive SOL price.moved, SHOULD receive coin.listed & global news
    store.create(
      {
        mint: JUP_MINT,
        symbol: "JUP",
        direction: "above",
        targetPriceE18: price("2"),
        endpoint: PUSH_ENDPOINT_B,
        ...keysB,
      },
      NOW,
    );

    // 1. cg.coin.price.moved (sha256= prefix format) -> only Subscriber A
    const moveRaw = JSON.stringify({
      event: "cg.coin.price.moved",
      delivery_id: "dlv_001",
      data: { coin_id: "solana", price_usd: 195.4, change_pct: 6.2 },
    });
    const moveRes = await app.fetch(
      webhookRequest(moveRaw, { "x-cg-signature": sign(moveRaw, TEST_WEBHOOK_SECRET, "sha256=") }),
    );
    expect(moveRes.status).toBe(200);
    expect(await moveRes.json()).toEqual<CoinGeckoWebhookResponse>({
      accepted: true,
      duplicate: false,
      event: "cg.coin.price.moved",
      deliveryId: "dlv_001",
      matched: 1,
      sent: 1,
      failed: 0,
      vapidConfigured: true,
    });
    expect(sentEndpoints).toEqual([PUSH_ENDPOINT_A]);

    // Replay same delivery_id -> deduplicated, zero extra pushes
    const dupRes = await app.fetch(
      webhookRequest(moveRaw, { "x-cg-signature": sign(moveRaw, TEST_WEBHOOK_SECRET, "sha256=") }),
    );
    expect(dupRes.status).toBe(200);
    expect(await dupRes.json()).toMatchObject({ accepted: true, duplicate: true, sent: 0 });
    expect(sentEndpoints).toHaveLength(1);

    // 2. cg.coin.exchange.added (raw hex signature + header delivery ID) -> only Subscriber B (JUP)
    const exRaw = JSON.stringify({
      event: "cg.coin.exchange.added",
      data: { symbol: "jup", exchange: "Kraken" },
    });
    const exRes = await app.fetch(
      webhookRequest(exRaw, { "x-cg-signature": sign(exRaw), "x-cg-delivery-id": "dlv_002" }),
    );
    expect(exRes.status).toBe(200);
    expect(await exRes.json()).toMatchObject({ matched: 1, sent: 1, deliveryId: "dlv_002" });
    expect(sentEndpoints).toEqual([PUSH_ENDPOINT_A, PUSH_ENDPOINT_B]);

    // 3. cg.coin.listed -> broadcasts to all unique active subscribers (A + B)
    const listedRaw = JSON.stringify({
      event: "cg.coin.listed",
      delivery_id: "dlv_003",
      data: { symbol: "NEWX", name: "NewX Protocol" },
    });
    const listedRes = await app.fetch(
      webhookRequest(listedRaw, { "x-cg-signature": sign(listedRaw) }),
    );
    expect(listedRes.status).toBe(200);
    expect(await listedRes.json()).toMatchObject({ matched: 2, sent: 2 });

    // 4. cg.insight.published (untagged global) & 5. cg.news.published (tagged to SOL)
    const insightRaw = JSON.stringify({
      event: "cg.insight.published",
      delivery_id: "dlv_004",
      data: { title: "Solana DEX volume leads weekly inflows" },
    });
    const insightRes = await app.fetch(
      webhookRequest(insightRaw, { "x-cg-signature": sign(insightRaw) }),
    );
    expect(insightRes.status).toBe(200);
    expect(await insightRes.json()).toMatchObject({ matched: 2, sent: 2 });

    const newsRaw = JSON.stringify({
      event: "cg.news.published",
      delivery_id: "dlv_005",
      data: { title: "Solana validator upgrade live", coins: ["solana"] },
    });
    const newsRes = await app.fetch(webhookRequest(newsRaw, { "x-cg-signature": sign(newsRaw) }));
    expect(newsRes.status).toBe(200);
    expect(await newsRes.json()).toMatchObject({ matched: 1, sent: 1 });
  });

  it("gracefully no-ops push dispatch when VAPID is unconfigured, bounds dedupe memory, and never writes to disk", async () => {
    const { app, store, sentEndpoints } = setup({ withVapid: false });
    store.create(
      {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "above",
        targetPriceE18: price("200"),
        endpoint: PUSH_ENDPOINT_A,
        ...makeKeys(),
      },
      NOW,
    );

    const raw = JSON.stringify({
      event: "cg.coin.price.moved",
      delivery_id: "dlv_novapid",
      data: { coin_id: "solana", price_usd: 205 },
    });
    const res = await app.fetch(webhookRequest(raw, { "x-cg-signature": sign(raw) }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual<CoinGeckoWebhookResponse>({
      accepted: true,
      duplicate: false,
      event: "cg.coin.price.moved",
      deliveryId: "dlv_novapid",
      matched: 1,
      sent: 0,
      failed: 0,
      vapidConfigured: false,
    });
    expect(sentEndpoints).toHaveLength(0);

    // Bounded in-memory dedupe set evicts oldest ID once capacity is exceeded
    const dedupe = createBoundedDedupeSet(2);
    dedupe.add("a");
    dedupe.add("b");
    dedupe.add("c");
    expect(dedupe.size).toBe(2);
    expect(dedupe.has("a")).toBe(false);
    expect(dedupe.has("b")).toBe(true);
    expect(dedupe.has("c")).toBe(true);

    // Verify zero disk I/O imports in webhook implementation files (Rule 13)
    const srcA = readFileSync(new URL("./coingecko-webhook.ts", import.meta.url), "utf8");
    const srcB = readFileSync(new URL("./coingecko-webhook-format.ts", import.meta.url), "utf8");
    for (const src of [srcA, srcB]) {
      expect(src).not.toMatch(/node:fs|writeFile|appendFile|createWriteStream|localStorage/);
    }
  });
});
