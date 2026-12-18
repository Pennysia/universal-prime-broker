import { createECDH, generateKeyPairSync, randomBytes } from "node:crypto";
import { priceE18, mint as toMint, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createAlertRunner } from "./runner";
import { AlertStore } from "./store";
import { loadVapidConfig } from "./vapid";

function makeVapid() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pubJwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const privJwk = privateKey.export({ format: "jwk" }) as { d: string };
  const rawPub = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(pubJwk.x, "base64url"),
    Buffer.from(pubJwk.y, "base64url"),
  ]).toString("base64url");
  return loadVapidConfig({
    publicKey: rawPub,
    privateKey: privJwk.d,
    subject: "mailto:ops@pennysia.com",
  });
}

function makeSubKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
}

describe("alert evaluation runner", () => {
  it("evaluates active alerts, sends RFC 8291 push, marks triggered, and prunes 410 gone endpoints", async () => {
    const clock = fixedClock(unixMs(1_700_000_000_000));
    const store = new AlertStore();
    const vapid = makeVapid();
    const sub1 = makeSubKeys();
    const sub2 = makeSubKeys();
    const solMint = toMint("So11111111111111111111111111111111111111112");

    const a1 = store.create(
      {
        mint: solMint,
        symbol: "SOL",
        direction: "below",
        targetPriceE18: priceE18(100n * 10n ** 18n),
        endpoint: "https://fcm.googleapis.com/fcm/send/sub-ok",
        ...sub1,
      },
      clock.now(),
    );
    const a2 = store.create(
      {
        mint: solMint,
        symbol: "SOL",
        direction: "below",
        targetPriceE18: priceE18(100n * 10n ** 18n),
        endpoint: "https://fcm.googleapis.com/fcm/send/sub-gone",
        ...sub2,
      },
      clock.now(),
    );
    expect(a1.ok && a2.ok).toBe(true);

    const posted: string[] = [];
    const runner = createAlertRunner({
      store,
      vapid,
      clock,
      timers: fakeTimers(),
      log: captureLog(),
      coingecko: {
        shopPrices: async () =>
          new Map([
            [
              solMint,
              {
                value: { base: solMint, quote: "usd", value: priceE18(95n * 10n ** 18n) },
                observedAt: clock.now(),
                fetchedAt: clock.now(),
                source: { id: "coingecko", endpoint: "/simple/token_price" },
              },
            ],
          ]),
      },
      fetchFn: async (input) => {
        const url = String(input);
        posted.push(url);
        return new Response(null, { status: url.endsWith("sub-gone") ? 410 : 201 });
      },
    });

    const out = await runner.tick();
    expect(out).toEqual({ checked: 2, triggered: 2, sent: 1 });
    expect(posted).toHaveLength(2);
    expect(store.listActive()).toHaveLength(0);
    if (a1.ok && a2.ok) {
      expect(store.get(a1.alert.id)?.triggeredAt).toBe(clock.now());
      expect(store.get(a2.alert.id)).toBeNull(); // 410 gone endpoint pruned
    }
  });
});
