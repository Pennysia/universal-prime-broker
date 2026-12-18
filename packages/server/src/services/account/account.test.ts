import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import { lamports, type Mint, mint, raw, type TokenInfo, unixMs } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import type { OrderView } from "@upb/core/model/order";
import { SPL_ACCOUNT_RENT, TOKEN_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import { deriveAta } from "@upb/solana/tx/ata";
import { signedTransaction } from "@upb/solana/tx/serialize";
import { makeTransferSim } from "@upb/solana/tx/transfer/testing";
import { transferNetworkFee } from "@upb/solana/tx/transfer/types";
import type { AccountInfo, Address } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, jsonPost, routeHarness } from "../../http/testing";
import { encodeCsvCell, neutralizeCsvCell, ordersToCsv } from "./csv";
import { computeLandedVsQuotedBps, createDeliveryTracker } from "./delivery";
import { type AccountDeps, createAccountRoutes, type MarketPriceQuote } from "./routes";
import { mintAccount, sampleOrder, sysAccount, tokAccount } from "./testing";

const SENDER_KP = testKeypair(71);
const RECIPIENT_KP = testKeypair(72);
const OTHER_KP = testKeypair(73);
const USDC_MINT = mint(testKeypair(74).wallet);
const BONK_MINT = mint(testKeypair(75).wallet);
const BLOCKHASH = testKeypair(76).wallet;

const TEST_TOKENS: readonly TokenInfo[] = [
  {
    mint: WSOL_MINT,
    symbol: "SOL",
    name: "Solana",
    decimals: 9,
    program: "spl-token",
    coingeckoId: "solana",
    logoUrl: null,
    referencePool: null,
  },
  {
    mint: USDC_MINT,
    symbol: "USDC",
    name: "USD Coin",
    decimals: 6,
    program: "spl-token",
    coingeckoId: "usd-coin",
    logoUrl: null,
    referencePool: null,
  },
  {
    mint: BONK_MINT,
    symbol: "BONK",
    name: "Bonk",
    decimals: 5,
    program: "spl-token",
    coingeckoId: "bonk",
    logoUrl: null,
    referencePool: null,
  },
];

describe("delivery tracker", () => {
  it("reports null for empty metrics and exact bigint bps for recorded fills", () => {
    const tracker = createDeliveryTracker();
    const empty = tracker.summary();
    expect(empty.global.fillCount).toBe(0);
    expect(empty.global.medianLandedVsQuotedBps).toBeNull();
    expect(empty.global.p95LandedVsQuotedBps).toBeNull();
    expect(empty.global.positiveSlippageRate).toBeNull();
    expect(empty.global.beatQuoteRate).toBeNull();

    expect(computeLandedVsQuotedBps(10_000n, 10_050n)).toBe(50n);
    expect(computeLandedVsQuotedBps(10_000n, 9_950n)).toBe(-50n);
    expect(computeLandedVsQuotedBps(0n, 100n)).toBeNull();

    const fills: ["jupiter" | "raydium", bigint, bigint, number][] = [
      ["jupiter", 10_000n, 10_050n, 1_000],
      ["jupiter", 10_000n, 10_000n, 2_000],
      ["jupiter", 10_000n, 9_980n, 3_000],
      ["raydium", 10_000n, 10_100n, 4_000],
    ];
    for (const [provider, q, l, at] of fills) {
      tracker.record({
        quotedOutRaw: raw(q),
        landedOutRaw: raw(l),
        slippageBps: 50,
        provider,
        landedAt: unixMs(at),
        sellMint: WSOL_MINT,
        buyMint: USDC_MINT,
      });
    }
    const summary = tracker.summary();
    expect(summary.global.fillCount).toBe(4);
    expect(summary.global.medianLandedVsQuotedBps).toBe(25);
    expect(summary.global.p95LandedVsQuotedBps).toBe(100);
    expect(summary.global.positiveSlippageRateBps).toBe(5_000);
    expect(summary.global.beatQuoteRateBps).toBe(7_500);
    expect(summary.providers["jupiter"]?.fillCount).toBe(3);
    expect(summary.providers["jupiter"]?.medianLandedVsQuotedBps).toBe(0);
    expect(summary.providers["raydium"]?.positiveSlippageRate).toBe(1);
  });
});

describe("CSV serializer", () => {
  it("neutralizes formula-injection triggers and formats RFC-4180 CSV", () => {
    expect(neutralizeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(neutralizeCsvCell("+1+1")).toBe("'+1+1");
    expect(neutralizeCsvCell("-2+3")).toBe("'-2+3");
    expect(neutralizeCsvCell("@SUM(1+1)")).toBe("'@SUM(1+1)");
    expect(neutralizeCsvCell("\t=HYPERLINK()")).toBe("'\t=HYPERLINK()");
    expect(neutralizeCsvCell(" =1+1")).toBe("' =1+1");
    expect(neutralizeCsvCell("normal_value")).toBe("normal_value");
    expect(encodeCsvCell('=1,"quoted"')).toBe('"\'=1,""quoted"""');

    const csv = ordersToCsv([
      sampleOrder(SENDER_KP.wallet, USDC_MINT, "=EVIL()", 150_000_000n, "+sig,with,commas"),
      sampleOrder(SENDER_KP.wallet, USDC_MINT, "o_normal", null, null),
    ]);
    expect(csv.endsWith("\r\n")).toBe(true);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("'=EVIL()");
    expect(lines[1]).toContain('"\'+sig,with,commas"');
    expect(lines[2]).toContain("o_normal,failed");
  });
});

describe("account routes", () => {
  function setupRoutes(overrides: Partial<AccountDeps> = {}) {
    const clock = fixedClock(1_700_000_100_000);
    const delivery = createDeliveryTracker();
    delivery.record({
      quotedOutRaw: raw(10_000n),
      landedOutRaw: raw(10_040n),
      slippageBps: 50,
      provider: "jupiter",
      landedAt: unixMs(1_700_000_050_000),
      sellMint: WSOL_MINT,
      buyMint: USDC_MINT,
    });
    const sentWires: Uint8Array[] = [];
    const accounts = new Map<Address, AccountInfo | null>();
    const senderAddr = SENDER_KP.wallet as string as Address;
    const recipientAddr = RECIPIENT_KP.wallet as string as Address;
    accounts.set(senderAddr, sysAccount(senderAddr, 5_000_000_000n));
    accounts.set(recipientAddr, sysAccount(recipientAddr, 1_000_000n));
    accounts.set(USDC_MINT as string as Address, mintAccount(USDC_MINT as string as Address, 6));

    let nextRand = 1;
    const orders = [
      sampleOrder(SENDER_KP.wallet, USDC_MINT, "o_2", 151_000_000n, "sig2"),
      sampleOrder(SENDER_KP.wallet, USDC_MINT, "=o_1", 149_000_000n, "sig1"),
    ];
    let simPostOverride: Map<Address, AccountInfo | null> | null = null;
    let simFee = transferNetworkFee(false);

    const deps: AccountDeps = {
      rpc: {
        getLatestBlockhash: async () => ({
          blockhash: BLOCKHASH,
          lastValidBlockHeight: 500n,
          contextSlot: 100n,
        }),
        getMultipleAccounts: async (addrs) => addrs.map((a) => accounts.get(a) ?? null),
        getMinimumBalanceForRentExemption: async () => lamports(SPL_ACCOUNT_RENT),
        simulateTransaction: async (wire, req) => {
          const post =
            simPostOverride ??
            new Map<Address, AccountInfo | null>([
              ...accounts,
              [senderAddr, sysAccount(senderAddr, 5_000_000_000n - 1_000_000_000n - simFee)],
              [recipientAddr, sysAccount(recipientAddr, 1_000_000n + 1_000_000_000n)],
            ]);
          return makeTransferSim(wire.subarray(65), accounts, post, req, simFee, {
            unitsConsumed: 3_000n,
          });
        },
        sendTransaction: async (wire) => {
          sentWires.push(wire);
          return base58Encode(wire.subarray(1, 65));
        },
      },
      sender: null,
      clock,
      random: (n) => Uint8Array.from({ length: n }, () => nextRand++ & 0xff),
      tokens: TEST_TOKENS,
      getMarketPrices: async () =>
        new Map<Mint, MarketPriceQuote>([
          [
            WSOL_MINT,
            {
              priceUsd: 200,
              change24hPct: 5,
              observedAt: unixMs(clock.now() - 10_000),
              source: "coingecko",
            },
          ],
          [
            USDC_MINT,
            {
              priceUsd: 1,
              change24hPct: 0,
              observedAt: unixMs(clock.now() - 600_000),
              source: "coingecko",
            },
          ],
        ]),
      getWalletOrders: () => orders,
      delivery,
      ...overrides,
    };

    const routes = createAccountRoutes(deps);
    const app = routeHarness(routes, { clock, log: captureLog(), timers: fakeTimers(clock) });
    return {
      app,
      routes,
      clock,
      accounts,
      sentWires,
      setSim: (post: Map<Address, AccountInfo | null>, fee: bigint) => {
        simPostOverride = post;
        simFee = lamports(fee);
      },
    };
  }

  it("declares access: public on every account route", () => {
    const { routes } = setupRoutes();
    expect(routes).toHaveLength(13);
    for (const r of routes) expect(r.access).toBe("public");
  });

  it("serves portfolio with live prices, null+reason for stale/missing prices, and recent orders", async () => {
    const { app, accounts } = setupRoutes();
    const senderAddr = SENDER_KP.wallet as string as Address;
    const usdcAta = await deriveAta(senderAddr, USDC_MINT, TOKEN_PROGRAM);
    const bonkAta = await deriveAta(senderAddr, BONK_MINT, TOKEN_PROGRAM);
    accounts.set(usdcAta, tokAccount(usdcAta, USDC_MINT, senderAddr, 50_000_000n));
    accounts.set(bonkAta, tokAccount(bonkAta, BONK_MINT, senderAddr, 100_000n));

    const res = await app.fetch(`/api/v1/portfolio/${SENDER_KP.wallet}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      totalUsd: number;
      unpricedCount: number;
      holdings: { symbol: string; valueUsd: number | null; priceReason: string | null }[];
      recentOrders: OrderView[];
    };
    expect(body.totalUsd).toBe(1000);
    expect(body.unpricedCount).toBe(2);
    expect(body.holdings.find((h) => h.symbol === "USDC")?.priceReason).toBe("stale_price");
    expect(body.holdings.find((h) => h.symbol === "BONK")?.priceReason).toBe("no_price");
    expect(body.recentOrders).toHaveLength(2);

    const bad = await app.fetch("/api/v1/portfolio/not-a-wallet");
    expect(bad.status).toBe(400);
  });

  it("serves paginated order history JSON and formula-safe CSV attachment", async () => {
    const { app } = setupRoutes();
    const jsonRes = await app.fetch(
      `/api/v1/portfolio/${SENDER_KP.wallet}/orders?limit=1&offset=0`,
    );
    expect(jsonRes.status).toBe(200);
    const page = (await jsonRes.json()) as { total: number; hasMore: boolean; orders: OrderView[] };
    expect(page.total).toBe(2);
    expect(page.hasMore).toBe(true);
    expect(page.orders).toHaveLength(1);

    const csvRes = await app.fetch(`/api/v1/portfolio/${SENDER_KP.wallet}/orders?format=csv`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    expect(csvRes.headers.get("content-disposition")).toContain("attachment");
    expect(await csvRes.text()).toContain("'=o_1");
  });

  it("serves GET /api/v1/delivery with optional provider filter", async () => {
    const { app } = setupRoutes();
    const res = await app.fetch("/api/v1/delivery?provider=jupiter");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      global: { fillCount: number; medianLandedVsQuotedBps: number };
    };
    expect(body.global.fillCount).toBe(1);
    expect(body.global.medianLandedVsQuotedBps).toBe(40);
    expect((await app.fetch("/api/v1/delivery?provider=unknown")).status).toBe(400);
  });

  it("builds and submits SOL withdraw with exact-bytes check, and rejects tampering, replay, and expiry", async () => {
    const { app, clock, sentWires } = setupRoutes();
    const buildRes = await app.fetch(
      jsonPost("/api/v1/withdraw/build", {
        wallet: SENDER_KP.wallet,
        recipient: RECIPIENT_KP.wallet,
        mint: WSOL_MINT,
        amount: "1000000000",
      }),
    );
    expect(buildRes.status).toBe(200);
    const built = (await buildRes.json()) as {
      ticketId: string;
      messageBase64: string;
      expiresAt: number;
      summary: { isNativeSol: boolean; amount: string };
    };
    expect(built.summary.isNativeSol).toBe(true);
    const message = decodeBase64(built.messageBase64) as Uint8Array;

    // Tampered message byte -> 400 message_mismatch.
    const tamperedMsg = new Uint8Array(message);
    tamperedMsg[tamperedMsg.length - 1] = (tamperedMsg[tamperedMsg.length - 1] ?? 0) ^ 0xff;
    const tamperRes = await app.fetch(
      jsonPost("/api/v1/withdraw/submit", {
        ticketId: built.ticketId,
        signedTransaction: encodeBase64(
          signedTransaction(SENDER_KP.sign(tamperedMsg), tamperedMsg),
        ),
      }),
    );
    expect(tamperRes.status).toBe(400);
    expect(await errorCode(tamperRes)).toBe("message_mismatch");

    // Wrong signer -> 400 signature_invalid.
    const wrongSigRes = await app.fetch(
      jsonPost("/api/v1/withdraw/submit", {
        ticketId: built.ticketId,
        signedTransaction: encodeBase64(signedTransaction(OTHER_KP.sign(message), message)),
      }),
    );
    expect(wrongSigRes.status).toBe(400);
    expect(await errorCode(wrongSigRes)).toBe("signature_invalid");

    // Honest signature -> 200 submitted.
    const goodSig = SENDER_KP.sign(message);
    const goodWire = signedTransaction(goodSig, message);
    const submitRes = await app.fetch(
      jsonPost("/api/v1/withdraw/submit", {
        ticketId: built.ticketId,
        signedTransaction: encodeBase64(goodWire),
      }),
    );
    expect(submitRes.status).toBe(200);
    const submitted = (await submitRes.json()) as { signature: string; status: string };
    expect(submitted.status).toBe("submitted");
    expect(submitted.signature).toBe(base58Encode(goodSig));
    expect(sentWires).toHaveLength(1);

    // Replay -> 409 order_state, never re-sent.
    const replayRes = await app.fetch(
      jsonPost("/api/v1/withdraw/submit", {
        ticketId: built.ticketId,
        signedTransaction: encodeBase64(goodWire),
      }),
    );
    expect(replayRes.status).toBe(409);
    expect(await errorCode(replayRes)).toBe("order_state");
    expect(sentWires).toHaveLength(1);

    // Expired ticket -> 410 order_expired.
    const build2 = await app.fetch(
      jsonPost("/api/v1/withdraw/build", {
        wallet: SENDER_KP.wallet,
        recipient: RECIPIENT_KP.wallet,
        mint: WSOL_MINT,
        amount: "1000000000",
      }),
    );
    const built2 = (await build2.json()) as { ticketId: string; messageBase64: string };
    clock.advance(60_000);
    const msg2 = decodeBase64(built2.messageBase64) as Uint8Array;
    const expiredRes = await app.fetch(
      jsonPost("/api/v1/withdraw/submit", {
        ticketId: built2.ticketId,
        signedTransaction: encodeBase64(signedTransaction(SENDER_KP.sign(msg2), msg2)),
      }),
    );
    expect(expiredRes.status).toBe(410);
    expect(await errorCode(expiredRes)).toBe("order_expired");
  });

  it("builds SPL withdraw with recipient ATA creation and rejects off-curve recipient", async () => {
    const { app, accounts, setSim } = setupRoutes();
    const senderAddr = SENDER_KP.wallet as string as Address;
    const recipientAddr = RECIPIENT_KP.wallet as string as Address;
    const srcAta = await deriveAta(senderAddr, USDC_MINT, TOKEN_PROGRAM);
    const dstAta = await deriveAta(recipientAddr, USDC_MINT, TOKEN_PROGRAM);
    accounts.set(srcAta, tokAccount(srcAta, USDC_MINT, senderAddr, 500_000_000n));
    accounts.set(dstAta, null);

    const tokenFee = transferNetworkFee(true);
    setSim(
      new Map<Address, AccountInfo | null>([
        ...accounts,
        [senderAddr, sysAccount(senderAddr, 5_000_000_000n - tokenFee - SPL_ACCOUNT_RENT)],
        [srcAta, tokAccount(srcAta, USDC_MINT, senderAddr, 300_000_000n)],
        [dstAta, tokAccount(dstAta, USDC_MINT, recipientAddr, 200_000_000n)],
      ]),
      tokenFee,
    );

    const res = await app.fetch(
      jsonPost("/api/v1/withdraw/build", {
        wallet: SENDER_KP.wallet,
        recipient: RECIPIENT_KP.wallet,
        mint: USDC_MINT,
        amount: "200000000",
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: { createRecipientAta: boolean; recipientRentLamports: string };
    };
    expect(body.summary.createRecipientAta).toBe(true);
    expect(body.summary.recipientRentLamports).toBe(SPL_ACCOUNT_RENT.toString());

    const badRes = await app.fetch(
      jsonPost("/api/v1/withdraw/build", {
        wallet: SENDER_KP.wallet,
        recipient: dstAta,
        mint: WSOL_MINT,
        amount: "1000000",
      }),
    );
    expect(badRes.status).toBe(400);
  });
});
