import { lamports, unixMs } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import {
  JUPITER_POSITION_DISC,
  JUPITER_POSITION_MIN_BYTES,
} from "@upb/solana/perps/jupiter-position";
import { signedTransaction } from "@upb/solana/tx/serialize";
import type { AccountInfo, Address } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { jsonPost, routeHarness } from "../../http/testing";
import { createPerpsAccountLoader } from "./account";
import { quantizePacificaBase } from "./order-build-pacifica";
import { createPerpsOrderRoutes } from "./order-routes";
import type { PerpsOrderBuildResponse } from "./order-types";
import { createPerpsVenueRegistry } from "./venues";

const NOW = unixMs(1_797_000_000_000);

function setup(opts: { perpsEnabled?: boolean; simFail?: boolean; pacificaReject?: boolean } = {}) {
  const kp = testKeypair();
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const relayed: { url: string; body: Record<string, unknown> }[] = [];
  const sentTxs: Uint8Array[] = [];

  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/info")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: [{ symbol: "SOL", max_leverage: 20, min_order_size: "10", lot_size: "0.01" }],
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/info/prices")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: [
            {
              symbol: "SOL",
              mark: "60",
              oracle: "60",
              funding: "0.00001",
              open_interest: "1000000",
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/info/fees")) {
      return new Response(
        JSON.stringify({ success: true, data: [{ level: 0, taker_fee_rate: "0.0004" }] }),
        { status: 200 },
      );
    }
    if (url.includes("perps.jup.test")) {
      return new Response(
        JSON.stringify({
          markets: [
            {
              symbol: "SOL",
              markPrice: "60",
              indexPrice: "60",
              maxLeverage: 250,
              takerFeeBps: 6,
              maintenanceMarginBps: 20,
              minNotionalUsd: "10",
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (init?.method === "POST" && url.includes("api.pacifica.fi")) {
      relayed.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      if (opts.pacificaReject) {
        return new Response(
          JSON.stringify({ success: false, error: "Insufficient margin for order" }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ success: true, data: { order_id: "pac-ord-42" } }), {
        status: 200,
      });
    }
    return new Response("not found", { status: 404 });
  };

  const rpc = {
    async getLatestBlockhash() {
      return {
        blockhash: "11111111111111111111111111111111",
        lastValidBlockHeight: 999_999n,
        contextSlot: 123_456n,
      };
    },
    async simulateTransaction() {
      return {
        err: opts.simFail ? { instructionIndex: 2, custom: 6001, raw: "err" } : null,
        logs: [],
        unitsConsumed: 85_000n,
        accounts: [],
        balances: {
          accountKeys: [],
          preLamports: [],
          postLamports: [],
          preTokens: [],
          postTokens: [],
          fee: null,
        },
        inner: [],
      };
    },
    async sendTransaction(wire: Uint8Array) {
      sentTxs.push(wire);
      return "sig";
    },
  };

  const venues = createPerpsVenueRegistry({
    fetchFn,
    clock,
    jupiterPerpsUrl: "https://perps.jup.test/v1/market-stats",
  });
  let seq = 1;
  const routes = createPerpsOrderRoutes({
    venues,
    config: {
      perpsEnabled: opts.perpsEnabled ?? true,
      allowedVenues: ["pacifica", "phoenix", "jupiter_perps"],
      maxLeverage: 20,
      maxNotionalUsd: 50_000,
    },
    rpc,
    fetchFn,
    clock,
    log,
    random: (n) => new Uint8Array(n).fill(seq++),
  });
  const app = routeHarness(routes, { clock, log, timers });
  return { app, kp, relayed, sentTxs, routes };
}

describe("perps order build, submit, and status routes", () => {
  it("builds, verifies Ed25519 signatures, and relays Pacifica open messages cleanly", async () => {
    const { app, kp, relayed, routes } = setup();
    expect(routes.every((r) => r.access === "public")).toBe(true);

    const buildRes = await app.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "pacifica",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: kp.wallet,
      }),
    );
    expect(buildRes.status).toBe(200);
    const built = (await buildRes.json()) as Extract<PerpsOrderBuildResponse, { kind: "message" }>;
    expect(built.kind).toBe("message");
    expect(built.messages).toHaveLength(2);
    expect(built.messages.map((m) => m.type)).toEqual(["update_leverage", "create_market_order"]);
    // $500 / $60 = 8.3333... quantized down to Pacifica's 0.01 SOL lot_size -> "8.33".
    expect(built.review.sizeBase).toBe("8.33");

    // Bad signature is rejected before any upstream relay.
    const badSub = await app.fetch(
      jsonPost(`/api/v1/perps/orders/${built.orderId}/submit`, {
        signatures: built.messages.map((m) => ({
          id: m.id,
          signature: base58Encode(new Uint8Array(64)),
        })),
      }),
    );
    expect(badSub.status).toBe(400);
    expect(relayed).toHaveLength(0);

    // Valid Ed25519 signatures over exact stored bytes relay cleanly.
    const validSigs = await Promise.all(
      built.messages.map(async (m) => ({
        id: m.id,
        signature: base58Encode(
          await kp.sign(new Uint8Array(Buffer.from(m.signingBytesB64, "base64"))),
        ),
      })),
    );
    const okSub = await app.fetch(
      jsonPost(`/api/v1/perps/orders/${built.orderId}/submit`, { signatures: validSigs }),
    );
    expect(okSub.status).toBe(200);
    expect(await okSub.json()).toMatchObject({
      orderId: built.orderId,
      venue: "pacifica",
      status: "filled",
      venueOrderId: "pac-ord-42",
      signature: null,
    });
    expect(relayed).toHaveLength(2);
    // Verify Pacifica client_order_id is a valid RFC 4122 UUID v4 string.
    const orderBody = relayed[1]?.body as { client_order_id?: string };
    expect(orderBody.client_order_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );

    // Replay returns 409 conflict; GET status returns filled receipt.
    const replay = await app.fetch(
      jsonPost(`/api/v1/perps/orders/${built.orderId}/submit`, { signatures: validSigs }),
    );
    expect(replay.status).toBe(409);

    const statusRes = await app.fetch(`/api/v1/perps/orders/${built.orderId}`);
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({ status: "filled", venueOrderId: "pac-ord-42" });
  });

  it("allows close/withdraw even when perpsEnabled is false, while blocking new opens", async () => {
    const { app, kp } = setup({ perpsEnabled: false });

    const openRes = await app.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "pacifica",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: kp.wallet,
      }),
    );
    expect(openRes.status).toBe(503);

    const closeRes = await app.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "pacifica",
        action: "close",
        symbol: "SOL",
        side: "long",
        sizeBase: "5",
        wallet: kp.wallet,
      }),
    );
    expect(closeRes.status).toBe(200);
  });

  it("builds, simulates, verifies exact bytes, and submits Jupiter Perps open transactions", async () => {
    const failSim = setup({ simFail: true });
    const failedBuild = await failSim.app.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "jupiter_perps",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: failSim.kp.wallet,
      }),
    );
    expect(failedBuild.status).toBe(422);

    const { app, kp, sentTxs } = setup();
    const buildRes = await app.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "jupiter_perps",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: kp.wallet,
      }),
    );
    expect(buildRes.status).toBe(200);
    const built = (await buildRes.json()) as Extract<
      PerpsOrderBuildResponse,
      { kind: "transaction" }
    >;
    expect(built.kind).toBe("transaction");
    expect(built.messageHash).toHaveLength(64);

    const unsignedWire = new Uint8Array(Buffer.from(built.transactionB64, "base64"));
    const messageBytes = unsignedWire.subarray(65);

    // Tampered message byte is refused with message_mismatch.
    const tampered = Uint8Array.from(messageBytes);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    const tamperedSig = await kp.sign(tampered);
    const badSubmit = await app.fetch(
      jsonPost(`/api/v1/perps/orders/${built.orderId}/submit`, {
        signedTransaction: Buffer.from(signedTransaction(tamperedSig, tampered)).toString("base64"),
      }),
    );
    expect(badSubmit.status).toBe(400);
    expect(sentTxs).toHaveLength(0);

    // Valid signature over exact stored message bytes submits cleanly.
    const sig = await kp.sign(messageBytes);
    const okSubmit = await app.fetch(
      jsonPost(`/api/v1/perps/orders/${built.orderId}/submit`, {
        signedTransaction: Buffer.from(signedTransaction(sig, messageBytes)).toString("base64"),
      }),
    );
    expect(okSubmit.status).toBe(200);
    expect(await okSubmit.json()).toMatchObject({
      orderId: built.orderId,
      venue: "jupiter_perps",
      status: "submitted",
      signature: base58Encode(sig),
    });
    expect(sentTxs).toHaveLength(1);
  });

  it("quantizes Pacifica order amounts to exact lot_size multiples and fails closed below one lot", () => {
    expect(quantizePacificaBase(500_000_000n, 60_000_000n, "0.01")).toBe("8.33");
    expect(quantizePacificaBase(500_000_000n, 2_345n, "1")).toBe("213219");
    expect(quantizePacificaBase(500_000_000n, 60_000_000_000n, "0.00001")).toBe("0.00833");
    expect(quantizePacificaBase(1_000_000n, 60_000_000_000n, "0.001")).toBeNull();
  });

  it("surfaces Pacifica HTTP-200 success:false rejections and builds Jupiter Perps close tx cleanly", async () => {
    const rej = setup({ pacificaReject: true });
    const bRes = await rej.app.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "pacifica",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: rej.kp.wallet,
      }),
    );
    const built = (await bRes.json()) as Extract<PerpsOrderBuildResponse, { kind: "message" }>;
    const sigs = await Promise.all(
      built.messages.map(async (m) => ({
        id: m.id,
        signature: base58Encode(
          await rej.kp.sign(new Uint8Array(Buffer.from(m.signingBytesB64, "base64"))),
        ),
      })),
    );
    const subRes = await rej.app.fetch(
      jsonPost(`/api/v1/perps/orders/${built.orderId}/submit`, { signatures: sigs }),
    );
    expect(subRes.status).toBe(502);
    expect(await subRes.json()).toMatchObject({
      error: {
        code: "upstream_unavailable",
        detail: { reason: "Insufficient margin for order" },
      },
    });
    const failedStatus = await rej.app.fetch(`/api/v1/perps/orders/${built.orderId}`);
    expect(await failedStatus.json()).toMatchObject({ status: "failed" });

    const closeRes = await rej.app.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "jupiter_perps",
        action: "close",
        symbol: "SOL",
        side: "long",
        sizeBase: "5",
        wallet: rej.kp.wallet,
      }),
    );
    expect(closeRes.status).toBe(200);
    const closeBuilt = (await closeRes.json()) as Extract<
      PerpsOrderBuildResponse,
      { kind: "transaction" }
    >;
    expect(closeBuilt.kind).toBe("transaction");
    expect(closeBuilt.messageHash).toHaveLength(64);
  });

  it("loads on-chain Jupiter Perps positions and retries Pacifica keyless on 401", async () => {
    const clock = fixedClock(NOW);
    const wallet = testKeypair().wallet;
    const posBuf = new Uint8Array(JUPITER_POSITION_MIN_BYTES);
    posBuf.set(JUPITER_POSITION_DISC, 0);
    const view = new DataView(posBuf.buffer);
    posBuf[152] = 1; // SOL long (slot 0)
    view.setBigUint64(153, 100_000_000n, true);
    view.setBigUint64(161, 500_000_000n, true);
    view.setBigUint64(169, 100_000_000n, true);

    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("api.pacifica.fi") && new Headers(init?.headers).has("PF-API-KEY")) {
        return new Response("invalid api key", { status: 401 });
      }
      if (url.includes("/api/v1/account?account=")) {
        return new Response(JSON.stringify({ success: true, data: { balance: "0" } }));
      }
      if (url.includes("/api/v1/positions?account=")) {
        return new Response(JSON.stringify({ success: true, data: [] }));
      }
      if (url.includes("perps.jup.test")) {
        return new Response(
          JSON.stringify({
            markets: [
              {
                symbol: "SOL",
                markPrice: "110",
                indexPrice: "110",
                maxLeverage: 250,
                takerFeeBps: 6,
              },
            ],
          }),
        );
      }
      return new Response("not found", { status: 404 });
    };

    const rpc = {
      async getMultipleAccounts(addrs: readonly Address[]): Promise<(AccountInfo | null)[]> {
        return addrs.map((address, i) =>
          i === 0
            ? {
                address,
                owner: address,
                lamports: lamports(1n),
                executable: false,
                data: posBuf,
                space: BigInt(posBuf.length),
              }
            : null,
        );
      },
    };
    const venues = createPerpsVenueRegistry({
      fetchFn,
      clock,
      jupiterPerpsUrl: "https://perps.jup.test/v1/market-stats",
    });
    const loader = createPerpsAccountLoader({
      fetchFn,
      clock,
      venues,
      rpc,
      pacificaApiKey: { reveal: () => "bad-key", toJSON: () => "[REDACTED]" },
    });
    const snap = await loader.load(wallet);
    expect(snap?.venues.find((v) => v.venue === "pacifica")?.ok).toBe(true);
    expect(snap?.venues.find((v) => v.venue === "jupiter_perps")).toMatchObject({
      ok: true,
      initialized: true,
      collateralUsd: "100",
      unrealizedPnlUsd: "50",
      positionCount: 1,
    });
    expect(snap?.positions).toEqual([
      expect.objectContaining({
        venue: "jupiter_perps",
        symbol: "SOL",
        side: "long",
        sizeBase: "5",
        entryPriceUsd: "100",
        markPriceUsd: "110",
        collateralUsd: "100",
        unrealizedPnlUsd: "50",
        liquidationPriceUsd: "80.2",
        isolated: true,
      }),
    ]);
  });
});
