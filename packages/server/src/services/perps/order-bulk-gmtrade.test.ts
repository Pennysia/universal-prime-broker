import { DEFAULT_PERPS_ALLOWED_VENUES } from "@upb/core/contract/admin";
import { lamports, unixMs } from "@upb/core/model/amount";
import { base58Decode, base58Encode } from "@upb/core/model/base58";
import {
  deriveGmtradeMarketAddress,
  deriveGmtradePositionAddress,
  GMSOL_DEFAULT_STORE,
  GMSOL_STORE_PROGRAM_ID,
  GMTRADE_USDC_MINT,
} from "@upb/solana/perps/gmtrade-state";
import { signedTransaction } from "@upb/solana/tx/serialize";
import type { AccountInfo, Address, SignatureStatus } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { jsonPost, routeHarness } from "../../http/testing";
import { createPerpsOrderRoutes } from "./order-routes";
import type { PerpsOrderBuildResponse } from "./order-types";
import { createPerpsVenueRegistry } from "./venues";

const NOW = unixMs(1_797_000_000_000);
const SOL_POOL_ID = "6UU9sF5fryafHDYPcmVcV7ucfnYs6iMVcvb8p7SBQgTc" as Address;
const SOL_INDEX_MINT = "So1Zu7vPQQxrguzUehKAyVLpjcc769zxgBuDAsxTUMH" as Address;

function encodeAddr(a: string): Uint8Array {
  const bytes = base58Decode(a);
  if (bytes?.length !== 32) throw new Error(`bad address ${a}`);
  return bytes;
}

function makeMarketAccount(): AccountInfo {
  const data = new Uint8Array(260);
  data.set(encodeAddr(SOL_POOL_ID), 88);
  data.set(encodeAddr(SOL_INDEX_MINT), 120);
  data.set(encodeAddr(GMTRADE_USDC_MINT), 152);
  data.set(encodeAddr(GMTRADE_USDC_MINT), 184);
  data.set(encodeAddr(GMSOL_DEFAULT_STORE), 216);
  return {
    address: SOL_POOL_ID,
    owner: GMSOL_STORE_PROGRAM_ID,
    lamports: lamports(1_000_000n),
    executable: false,
    data,
    space: BigInt(data.length),
  };
}

function makeMintAccount(decimals: number): AccountInfo {
  const data = new Uint8Array(82);
  data[44] = decimals;
  return {
    address: SOL_INDEX_MINT,
    owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address,
    lamports: lamports(1_000_000n),
    executable: false,
    data,
    space: 82n,
  };
}

function makePositionAccount(owner: Address): AccountInfo {
  const data = new Uint8Array(256);
  data.set(encodeAddr(GMSOL_DEFAULT_STORE), 10);
  data[42] = 1; // Long
  data.set(encodeAddr(owner), 56);
  data.set(encodeAddr(SOL_POOL_ID), 88);
  data.set(encodeAddr(GMTRADE_USDC_MINT), 120);
  const dv = new DataView(data.buffer);
  dv.setBigUint64(184, 5_000_000_000n, true);
  dv.setBigUint64(200, 100_000_000n, true);
  dv.setBigUint64(216, 500n * 10n ** 12n, true);
  return {
    address: owner,
    owner: GMSOL_STORE_PROGRAM_ID,
    lamports: lamports(1_000_000n),
    executable: false,
    data,
    space: BigInt(data.length),
  };
}

async function setup(
  opts: {
    bulkReject?: boolean;
    gmtradeHasPosition?: boolean;
    ordersPaused?: boolean;
    senderOn?: boolean;
    sigStatus?: SignatureStatus | null;
  } = {},
) {
  const kp = testKeypair();
  const owner = kp.wallet as unknown as Address;
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const relayed: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] =
    [];
  const sentTxs: Uint8Array[] = [];

  const marketPda = await deriveGmtradeMarketAddress(SOL_POOL_ID);
  const posPda = await deriveGmtradePositionAddress(owner, SOL_POOL_ID, GMTRADE_USDC_MINT, true);

  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/exchangeInfo")) {
      return new Response(
        JSON.stringify([
          {
            symbol: "SOL-USD",
            baseAsset: "SOL",
            status: "TRADING",
            maxLeverage: 20,
            minNotional: "10",
            sizeIncrement: "0.01",
          },
        ]),
        { status: 200 },
      );
    }
    if (url.endsWith("/ticker/SOL-USD")) {
      return new Response(
        JSON.stringify({
          symbol: "SOL-USD",
          markPrice: "100",
          oraclePrice: "100",
          fundingRate: "0.0001",
          openInterest: "10000",
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/v1/pairs/solana")) {
      return new Response(
        JSON.stringify([
          {
            ticker_id: "SOL/USD[USDC-USDC]",
            base_currency: "SOL",
            target_currency: "USD",
            product_type: "Perpetual",
            last_price: 100,
            pool_id: SOL_POOL_ID,
            liquidity_in_usd: 5_000_000,
            open_interest: 1_000_000,
            funding_rate: 0.001,
            funding_interval_minutes: 60,
          },
        ]),
        { status: 200 },
      );
    }
    if (url.endsWith("/order") && init?.method === "POST") {
      const headers = (init.headers as Record<string, string> | undefined) ?? {};
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      relayed.push({ url, headers, body });
      if (opts.bulkReject) {
        return new Response(
          JSON.stringify({
            status: "ok",
            response: { data: { statuses: [{ status: "error", error: "insufficient margin" }] } },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          status: "ok",
          response: { data: { statuses: [{ filled: { oid: "bulk-ord-42" } }] } },
        }),
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const rpc = {
    async getLatestBlockhash() {
      return {
        blockhash: base58Encode(new Uint8Array(32).fill(7)),
        lastValidBlockHeight: 123_456n,
        contextSlot: 123_456n,
      };
    },
    async simulateTransaction() {
      return {
        err: null,
        logs: [],
        unitsConsumed: 40_000n,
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
      return base58Encode(new Uint8Array(64).fill(9));
    },
    async getMultipleAccounts(addrs: readonly Address[]) {
      return addrs.map((a) => {
        if (a === marketPda) return makeMarketAccount();
        if (a === SOL_INDEX_MINT) return makeMintAccount(9);
        if (a === posPda && opts.gmtradeHasPosition) return makePositionAccount(owner);
        return null;
      });
    },
    async getSignatureStatuses() {
      return [opts.sigStatus ?? null];
    },
  };

  const venues = createPerpsVenueRegistry({
    fetchFn,
    clock,
    timers,
    bulkBaseUrl: "https://bulk.test/api/v1",
    gmtradeBaseUrl: "https://gmtrade.test",
  });
  const sender = opts.senderOn
    ? {
        origin: "https://sender.test",
        send: async (wire: Uint8Array) => {
          sentTxs.push(wire);
          return base58Encode(new Uint8Array(64).fill(9));
        },
        counters: () => ({ calls: 0, rateLimited: 0, errors: 0 }),
      }
    : null;
  const routes = createPerpsOrderRoutes({
    venues,
    config: {
      perpsEnabled: true,
      ...(opts.ordersPaused === true ? { ordersPaused: true } : {}),
      allowedVenues: ["pacifica", "jupiter_perps", "phoenix", "bulk", "gmtrade"],
      maxLeverage: 20,
      maxNotionalUsd: 50_000,
    },
    rpc,
    sender,
    fetchFn,
    clock,
    log,
    random: (n) => new Uint8Array(n).fill(3),
    bulkBaseUrl: "https://bulk.test/api/v1",
  });
  return { kp, harness: routeHarness(routes, { clock, log, timers }), venues, relayed, sentTxs };
}

describe("Bulk.trade & GMTrade non-custodial execution + Orderly offline", () => {
  it("defaults DEFAULT_PERPS_ALLOWED_VENUES to Solana-native venues and keeps Orderly offline", async () => {
    for (const nonSol of ["hyperliquid", "orderly", "lighter", "aster", "backpack"]) {
      expect(DEFAULT_PERPS_ALLOWED_VENUES).not.toContain(nonSol);
    }
    expect(DEFAULT_PERPS_ALLOWED_VENUES).toContain("bulk");
    expect(DEFAULT_PERPS_ALLOWED_VENUES).toContain("gmtrade");

    const { venues } = await setup();
    const orderly = await venues.fetchVenue("orderly", new AbortController().signal);
    expect(orderly.ok).toBe(false);
  });

  it("builds, verifies Ed25519 signature, and submits Bulk open/close & deposit/withdraw orders", async () => {
    const { kp, harness, relayed, sentTxs } = await setup();

    // 1. Bulk open (kind: message, x-bulk-sig-mode: base58)
    const openRes = await harness.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "bulk",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: kp.wallet,
      }),
    );
    expect(openRes.status).toBe(200);
    const built = (await openRes.json()) as PerpsOrderBuildResponse;
    expect(built.kind).toBe("message");
    if (built.kind !== "message") return;
    expect(built.messages).toHaveLength(1);
    const firstMsg = built.messages[0];
    if (!firstMsg) return;
    const sig = kp.sign(new Uint8Array(Buffer.from(firstMsg.signingBytesB64, "base64")));
    const subRes = await harness.fetch(
      jsonPost(`/api/v1/perps/orders/${built.orderId}/submit`, {
        signatures: [{ id: firstMsg.id, signature: base58Encode(sig) }],
      }),
    );
    expect(subRes.status).toBe(200);
    const subBody = (await subRes.json()) as { status: string; venueOrderId: string | null };
    expect(subBody.status).toBe("filled");
    expect(subBody.venueOrderId).toBe("bulk-ord-42");
    expect(relayed[0]?.headers["x-bulk-sig-mode"]).toBe("base58");
    expect(relayed[0]?.body["account"]).toBe(kp.wallet);

    // 2. Bulk deposit (kind: transaction)
    const depRes = await harness.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "bulk",
        action: "deposit",
        symbol: "USDC",
        collateralUsd: "25",
        wallet: kp.wallet,
      }),
    );
    expect(depRes.status).toBe(200);
    const depBuilt = (await depRes.json()) as PerpsOrderBuildResponse;
    expect(depBuilt.kind).toBe("transaction");
    if (depBuilt.kind !== "transaction") return;
    const rawTx = new Uint8Array(Buffer.from(depBuilt.transactionB64, "base64"));
    const msgBytes = rawTx.subarray(65);
    const signedWire = signedTransaction(kp.sign(msgBytes), msgBytes);
    const depSub = await harness.fetch(
      jsonPost(`/api/v1/perps/orders/${depBuilt.orderId}/submit`, {
        signedTransaction: Buffer.from(signedWire).toString("base64"),
      }),
    );
    expect(depSub.status).toBe(200);
    expect(sentTxs).toHaveLength(1);
  });

  it("fails closed when Bulk returns HTTP 200 with status error inside statuses", async () => {
    const { kp, harness } = await setup({ bulkReject: true });
    const buildRes = await harness.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "bulk",
        action: "close",
        symbol: "SOL",
        side: "long",
        sizeBase: "1.5",
        wallet: kp.wallet,
      }),
    );
    const built = (await buildRes.json()) as PerpsOrderBuildResponse;
    expect(built.kind).toBe("message");
    if (built.kind !== "message") return;
    const firstMsg = built.messages[0];
    if (!firstMsg) return;
    const sig = kp.sign(new Uint8Array(Buffer.from(firstMsg.signingBytesB64, "base64")));
    const subRes = await harness.fetch(
      jsonPost(`/api/v1/perps/orders/${built.orderId}/submit`, {
        signatures: [{ id: firstMsg.id, signature: base58Encode(sig) }],
      }),
    );
    expect(subRes.status).toBe(502);
  });

  it("builds, simulates, verifies, and submits GMTrade open and close on-chain transactions", async () => {
    const { kp, harness, sentTxs } = await setup({ gmtradeHasPosition: true });

    const openRes = await harness.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "gmtrade",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: kp.wallet,
      }),
    );
    expect(openRes.status).toBe(200);
    const openBuilt = (await openRes.json()) as PerpsOrderBuildResponse;
    expect(openBuilt.kind).toBe("transaction");
    if (openBuilt.kind !== "transaction") return;
    const openRaw = new Uint8Array(Buffer.from(openBuilt.transactionB64, "base64"));
    const openMsg = openRaw.subarray(65);
    const openSub = await harness.fetch(
      jsonPost(`/api/v1/perps/orders/${openBuilt.orderId}/submit`, {
        signedTransaction: Buffer.from(signedTransaction(kp.sign(openMsg), openMsg)).toString(
          "base64",
        ),
      }),
    );
    expect(openSub.status).toBe(200);

    const closeRes = await harness.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "gmtrade",
        action: "close",
        symbol: "SOL",
        side: "long",
        wallet: kp.wallet,
      }),
    );
    expect(closeRes.status).toBe(200);
    const closeBuilt = (await closeRes.json()) as PerpsOrderBuildResponse;
    expect(closeBuilt.kind).toBe("transaction");
    if (closeBuilt.kind !== "transaction") return;
    const closeRaw = new Uint8Array(Buffer.from(closeBuilt.transactionB64, "base64"));
    const closeMsg = closeRaw.subarray(65);
    const closeSub = await harness.fetch(
      jsonPost(`/api/v1/perps/orders/${closeBuilt.orderId}/submit`, {
        signedTransaction: Buffer.from(signedTransaction(kp.sign(closeMsg), closeMsg)).toString(
          "base64",
        ),
      }),
    );
    expect(closeSub.status).toBe(200);
    expect(sentTxs).toHaveLength(2);
  });

  it("enforces global ordersPaused kill-switch, refuses Phoenix deposits, and honors Bulk isolated close", async () => {
    const paused = await setup({ ordersPaused: true });
    const pausedClose = await paused.harness.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "bulk",
        action: "close",
        symbol: "SOL",
        side: "long",
        sizeBase: "5",
        isolated: true,
        wallet: paused.kp.wallet,
      }),
    );
    expect(pausedClose.status).toBe(503);

    const active = await setup();
    const phoenixDep = await active.harness.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "phoenix",
        action: "deposit",
        symbol: "SOL",
        collateralUsd: "50",
        wallet: active.kp.wallet,
      }),
    );
    expect(phoenixDep.status).toBe(400);

    const isoClose = await active.harness.fetch(
      jsonPost("/api/v1/perps/orders/build", {
        venue: "bulk",
        action: "close",
        symbol: "SOL",
        side: "long",
        sizeBase: "5",
        isolated: true,
        wallet: active.kp.wallet,
      }),
    );
    expect(isoClose.status).toBe(200);
  });

  it("appends Helius Sender tip when sender is enabled and tracks on-chain confirmation status", async () => {
    const withSender = await setup({
      senderOn: true,
      sigStatus: {
        slot: 100n,
        confirmations: 1,
        failed: false,
        err: null,
        confirmationStatus: "confirmed",
      },
    });
    const noSender = await setup();
    const body = {
      venue: "bulk",
      action: "deposit",
      symbol: "USDC",
      collateralUsd: "25",
      wallet: withSender.kp.wallet,
    };
    const b1 = (await (
      await withSender.harness.fetch(jsonPost("/api/v1/perps/orders/build", body))
    ).json()) as PerpsOrderBuildResponse;
    const b2 = (await (
      await noSender.harness.fetch(
        jsonPost("/api/v1/perps/orders/build", { ...body, wallet: noSender.kp.wallet }),
      )
    ).json()) as PerpsOrderBuildResponse;
    if (b1.kind !== "transaction" || b2.kind !== "transaction") throw new Error("expected tx");
    // Sender-enabled tx carries the extra tip account + tip transfer instruction.
    expect(Buffer.from(b1.transactionB64, "base64").length).toBeGreaterThan(
      Buffer.from(b2.transactionB64, "base64").length,
    );
    const msg = new Uint8Array(Buffer.from(b1.transactionB64, "base64")).subarray(65);
    await withSender.harness.fetch(
      jsonPost(`/api/v1/perps/orders/${b1.orderId}/submit`, {
        signedTransaction: Buffer.from(signedTransaction(withSender.kp.sign(msg), msg)).toString(
          "base64",
        ),
      }),
    );
    const statusRes = await withSender.harness.fetch(
      new Request(`http://test/api/v1/perps/orders/${b1.orderId}`),
    );
    expect(statusRes.status).toBe(200);
    expect(((await statusRes.json()) as { status: string }).status).toBe("filled");
  });
});
