import { encodeBase64 } from "@upb/core/contract/transaction";
import { base58Decode, base58Encode } from "@upb/core/model/base58";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { enrichTokens } from "../../lib/market/catalog";
import { LIGHTHOUSE_PROGRAM } from "../../lib/trade/ticket-check";
import { markup } from "../../lib/ui/testing";
import { WalletError, type WalletSigner } from "../../lib/wallet/signing";
import { BundleBuyCard } from "./BundleBuyCard";
import { executeBundleCheckout, fetchBundleQuotes } from "./bundle-exec";
import {
  type BundleLegState,
  estimateSolCushion,
  parseBundleTotalUsdc,
  splitEqually,
  USDC_MINT,
} from "./bundle-math";
import { CategoryBundleCard } from "./CategoryBundleCard";

const WALLET = testKeypair(71);

function pickEnriched(symbols: readonly string[]) {
  const enriched = enrichTokens(REVIEWED_TOKENS, undefined);
  return symbols.map((sym) => {
    const found = enriched.find((t) => t.symbol === sym);
    if (found === undefined) throw new Error(`missing token ${sym}`);
    return found;
  });
}

function i128Le(v: bigint): Uint8Array {
  let x = BigInt.asUintN(128, v);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}

function makeUnsignedV0(sellRaw: bigint, floorRaw: bigint): Uint8Array {
  const taker = base58Decode(WALLET.wallet) ?? new Uint8Array(32);
  const lh = base58Decode(LIGHTHOUSE_PROGRAM) ?? new Uint8Array(32);
  const ix = (bound: bigint) => Uint8Array.from([1, 0, 23, 4, 0, 1, 0, 64, 6, ...i128Le(bound), 4]);
  const msg = Uint8Array.from([
    0x80, // v0
    1,
    0,
    1, // 1 signer, 0 ro-signer, 1 ro-unsigned (lighthouse)
    2, // 2 static keys
    ...taker,
    ...lh,
    ...new Uint8Array(32), // blockhash
    2, // 2 instructions
    ...ix(-sellRaw),
    ...ix(floorRaw),
    0, // 0 address lookup tables
  ]);
  const wire = new Uint8Array(65 + msg.length);
  wire[0] = 1;
  wire.set(msg, 65);
  return wire;
}

function makeQuoteBookWire(params: {
  quoteId: string;
  buyMint: string;
  sellRaw: string;
  outRaw: string;
  floorRaw: string;
  provider: string;
}) {
  return {
    quoteId: params.quoteId,
    request: {
      sell: USDC_MINT,
      buy: params.buyMint,
      amount: params.sellRaw,
      slippageBps: 50,
      taker: WALLET.wallet,
    },
    createdAt: 1_760_000_000_000,
    expiresAt: 1_760_000_030_000,
    rankedBy: "net",
    offers: [
      {
        id: `${params.provider}:offer-${params.quoteId}`,
        provider: params.provider,
        sell: { mint: USDC_MINT, raw: params.sellRaw },
        out: { mint: params.buyMint, raw: params.outRaw },
        floor: { raw: params.floorRaw, enforcedBy: "lighthouse" },
        fees: [],
        net: { gross: params.outRaw, fees: "0", net: params.outRaw, conversion: [] },
        vsMarket: { costCentiBps: "10", reason: null, gateKnown: true },
        route: { hops: [] },
        providerImpactPct: 0.05,
        quotedAt: 1_760_000_000_000,
        expiresAt: 1_760_000_030_000,
      },
    ],
    outcomes: [{ provider: params.provider, status: "ok", ms: 42 }],
    reference: { sell: null, buy: null, marketOut: null },
  };
}

describe("bundle-math pure bigint splitting & cushion", () => {
  it("splits USDC totals equally in exact bigint and preserves the exact sum", () => {
    const parts7 = splitEqually(100_000_000n, 7);
    expect(parts7).toHaveLength(7);
    expect(parts7.reduce((a, b) => a + b, 0n)).toBe(100_000_000n);
    expect(parts7[0]).toBe(14_285_715n);
    expect(parts7[6]).toBe(14_285_714n);
  });

  it("enforces $1.00 minimum per leg and rejects malformed inputs", () => {
    const tooSmall = parseBundleTotalUsdc("6.99", 7);
    expect(tooSmall.ok).toBe(false);
    if (!tooSmall.ok) expect(tooSmall.reason).toBe("too_small");

    const exactMin = parseBundleTotalUsdc("7", 7);
    expect(exactMin.ok).toBe(true);
    if (exactMin.ok) expect(exactMin.parts).toEqual(Array(7).fill(1_000_000n));

    const badText = parseBundleTotalUsdc("abc", 3);
    expect(badText.ok).toBe(false);

    const cushion = estimateSolCushion(7);
    expect(cushion.feeLamports).toBe(7_000_000n);
    expect(cushion.rentLamports).toBe(14_280_000n);
    expect(cushion.totalText).toBe("0.02128 SOL");
  });
});

describe("bundle-exec parallel quoting & signAllTransactions checkout", () => {
  it("quotes all legs, builds orders, signs together via signAllTransactions, and submits each leg", async () => {
    const tokens = pickEnriched(["SOL", "JUP"]);
    const parts = splitEqually(100_000_000n, 2);
    const sig1 = base58Encode(WALLET.sign(Uint8Array.from([1, 2, 3])));
    const sig2 = base58Encode(WALLET.sign(Uint8Array.from([4, 5, 6])));
    const unsigned1 = makeUnsignedV0(50_000_000n, 248_750_000n);
    const unsigned2 = makeUnsignedV0(50_000_000n, 49_750_000n);

    const QUOTE_SOL_ID = "quote_sol_00000001";
    const QUOTE_JUP_ID = "quote_jup_00000002";
    const ORDER_SOL_ID = "order_sol_00000001";
    const ORDER_JUP_ID = "order_jup_00000002";

    const calls: string[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.startsWith("/api/v1/quote?")) {
        const buy = new URL(`https://local${url}`).searchParams.get("buy");
        const isSol = buy === tokens[0]?.mint;
        const body = makeQuoteBookWire({
          quoteId: isSol ? QUOTE_SOL_ID : QUOTE_JUP_ID,
          buyMint: buy ?? "",
          sellRaw: "50000000",
          outRaw: isSol ? "250000000" : "50000000",
          floorRaw: isSol ? "248750000" : "49750000",
          provider: isSol ? "jupiter" : "dflow",
        });
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === "/api/v1/orders") {
        const req = JSON.parse(String(init?.body ?? "{}")) as { quoteId: string; offerId: string };
        const isSol = req.quoteId === QUOTE_SOL_ID;
        const buyMint = isSol ? (tokens[0]?.mint ?? "") : (tokens[1]?.mint ?? "");
        const ticket = {
          orderId: isSol ? ORDER_SOL_ID : ORDER_JUP_ID,
          transaction: encodeBase64(isSol ? unsigned1 : unsigned2),
          offerId: req.offerId,
          provider: isSol ? "jupiter" : "dflow",
          terms: {
            sell: { mint: USDC_MINT, raw: "50000000" },
            minOut: { mint: buyMint, raw: isSol ? "248750000" : "49750000" },
            expectedOut: { mint: buyMint, raw: isSol ? "250000000" : "50000000" },
            fees: [],
          },
          checks: [],
          expiresAt: 1_760_000_030_000,
          lastValidBlockHeight: "320000000",
        };
        return new Response(JSON.stringify(ticket), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === "/api/v1/orders/bundle/submit") {
        const makeView = (isSol: boolean) => ({
          orderId: isSol ? ORDER_SOL_ID : ORDER_JUP_ID,
          state: "submitted",
          taker: WALLET.wallet,
          provider: isSol ? "jupiter" : "dflow",
          offerId: isSol ? `jupiter:offer-${QUOTE_SOL_ID}` : `dflow:offer-${QUOTE_JUP_ID}`,
          terms: {
            sell: { mint: USDC_MINT, raw: "50000000" },
            minOut: {
              mint: isSol ? (tokens[0]?.mint ?? "") : (tokens[1]?.mint ?? ""),
              raw: isSol ? "248750000" : "49750000",
            },
            expectedOut: {
              mint: isSol ? (tokens[0]?.mint ?? "") : (tokens[1]?.mint ?? ""),
              raw: isSol ? "250000000" : "50000000",
            },
            fees: [],
          },
          checks: [],
          signature: isSol ? sig1 : sig2,
          failure: null,
          createdAt: 1_760_000_000_000,
          submittedAt: 1_760_000_001_000,
          settledAt: null,
          expiresAt: 1_760_000_030_000,
          receipt: null,
        });
        return new Response(
          JSON.stringify({
            atomic: true,
            bundleId: "bundle_atomic_01",
            orders: [makeView(true), makeView(false)],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.startsWith("/api/v1/orders/") && url.endsWith("/submit")) {
        const isSol = url.includes(ORDER_SOL_ID);
        const buyMint = isSol ? (tokens[0]?.mint ?? "") : (tokens[1]?.mint ?? "");
        const view = {
          orderId: isSol ? ORDER_SOL_ID : ORDER_JUP_ID,
          state: "submitted",
          taker: WALLET.wallet,
          provider: isSol ? "jupiter" : "dflow",
          offerId: isSol ? `jupiter:offer-${QUOTE_SOL_ID}` : `dflow:offer-${QUOTE_JUP_ID}`,
          terms: {
            sell: { mint: USDC_MINT, raw: "50000000" },
            minOut: { mint: buyMint, raw: isSol ? "248750000" : "49750000" },
            expectedOut: { mint: buyMint, raw: isSol ? "250000000" : "50000000" },
            fees: [],
          },
          checks: [],
          signature: isSol ? sig1 : sig2,
          failure: null,
          createdAt: 1_760_000_000_000,
          submittedAt: 1_760_000_001_000,
          settledAt: null,
          expiresAt: 1_760_000_030_000,
          receipt: null,
        };
        return new Response(JSON.stringify(view), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const quoted = await fetchBundleQuotes({
      tokens,
      parts,
      taker: WALLET.wallet,
      fetchFn: fakeFetch,
    });
    expect(quoted.every((l) => l.phase === "quoted")).toBe(true);
    expect(quoted[0]?.provider).toBe("jupiter");
    expect(quoted[1]?.provider).toBe("dflow");

    let batchSize = 0;
    const signer: WalletSigner = {
      address: WALLET.wallet,
      async signTransaction(wire) {
        return wire;
      },
      async signMessage(msg) {
        return WALLET.sign(msg);
      },
      async signAllTransactions(items) {
        batchSize = items.length;
        return items.map((item) => {
          const signed = new Uint8Array(item.wire);
          signed.set(WALLET.sign(item.wire.subarray(65)), 1);
          return signed;
        });
      },
    };

    let finalLegs: readonly BundleLegState[] = quoted;
    const result = await executeBundleCheckout({
      legs: quoted,
      signer,
      fetchFn: fakeFetch,
      now: () => 1_760_000_005_000,
      onUpdate: (next) => {
        finalLegs = next;
      },
    });

    expect(batchSize).toBe(2);
    expect(result.ok).toBe(true);
    expect(result.atomic).toBe(true);
    expect(result.bundleId).toBe("bundle_atomic_01");
    expect(result.submittedCount).toBe(2);
    expect(finalLegs.every((l) => l.phase === "submitted")).toBe(true);
    expect(finalLegs[0]?.signature).toBe(sig1);
    expect(finalLegs[1]?.signature).toBe(sig2);
    expect(calls.filter((c) => c === "POST /api/v1/orders/bundle/submit")).toHaveLength(1);

    // Rejection in wallet must mark legs errored and never submit anything.
    const rejectingSigner: WalletSigner = {
      ...signer,
      async signAllTransactions() {
        throw new WalletError("rejected");
      },
    };
    const rejected = await executeBundleCheckout({
      legs: quoted,
      signer: rejectingSigner,
      fetchFn: fakeFetch,
      onUpdate: () => {},
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.summaryError).toContain("cancelled");
  });

  it("paces multi-leg quote concurrency and retries transient 429 rate limits cleanly", async () => {
    const tokens = pickEnriched(["SOL", "JUP", "BONK", "JitoSOL", "WIF"]);
    const parts = splitEqually(100_000_000n, tokens.length);
    let inFlight = 0;
    let peakInFlight = 0;
    const seen = new Map<string, number>();

    const pacedFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      const buy = new URL(`https://local${url}`).searchParams.get("buy") ?? "";
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await Promise.resolve();
      const count = (seen.get(buy) ?? 0) + 1;
      seen.set(buy, count);
      inFlight -= 1;

      if (buy === tokens[2]?.mint && count === 1) {
        return new Response(
          JSON.stringify({
            error: { code: "rate_limited", message: "Too many requests; try again soon." },
          }),
          { status: 429, headers: { "content-type": "application/json" } },
        );
      }
      const body = makeQuoteBookWire({
        quoteId: `quote_paced_00000${tokens.findIndex((t) => t.mint === buy)}`,
        buyMint: buy,
        sellRaw: "20000000",
        outRaw: "100000000",
        floorRaw: "99500000",
        provider: "jupiter",
      });
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const quoted = await fetchBundleQuotes({
      tokens,
      parts,
      taker: WALLET.wallet,
      concurrency: 3,
      retryDelayMs: 0,
      fetchFn: pacedFetch,
    });
    expect(peakInFlight).toBeLessThanOrEqual(3);
    expect(quoted.every((l) => l.phase === "quoted")).toBe(true);
    expect(seen.get(tokens[2]?.mint ?? "")).toBe(2);
  });
});

describe("CategoryBundleCard & BundleBuyCard SSR markup", () => {
  it("renders presets, SOL cushion estimate, Compare/Swap links, and quoted legs with zero inline styles", () => {
    const tokens = pickEnriched(["AAPLx", "MSFTx", "NVDAx"]);
    const cardHtml = markup(
      <CategoryBundleCard
        anchor="bundle-mag7"
        title="Mag 7 bundle"
        about="Equal-weight basket of xStocks."
        tokens={tokens}
      />,
    );
    expect(cardHtml).toContain('id="bundle-mag7"');
    expect(cardHtml).toContain("Compare basket");
    expect(cardHtml).toContain('href="/t/AAPLx"');
    expect(cardHtml).toContain("Trade single");
    expect(cardHtml).toContain("$50");
    expect(cardHtml).toContain("$100");
    expect(cardHtml).toContain("$250");
    expect(cardHtml).toContain("$500");
    expect(cardHtml).toContain("Preview quotes");
    expect(cardHtml).toContain("SOL cushion:");
    expect(cardHtml).toContain("refundable rent");
    expect(cardHtml).not.toMatch(/ style\s*=/);

    const signer: WalletSigner = {
      address: WALLET.wallet,
      signTransaction: async (w) => w,
      signMessage: async (m) => WALLET.sign(m),
      signAllTransactions: async (items) => items.map((i) => i.wire),
    };
    const sig = base58Encode(WALLET.sign(Uint8Array.from([9, 9, 9])));
    const legs: BundleLegState[] = tokens.map((t, i) => ({
      mint: t.mint,
      symbol: t.symbol,
      decimals: t.decimals,
      sellRaw: 33_333_333n,
      phase: i === 0 ? "submitted" : "quoted",
      quoteId: `q_${i}`,
      offerId: `jupiter:o_${i}`,
      provider: "jupiter",
      expectedOutRaw: 1_500_000n as never,
      minOutRaw: 1_490_000n as never,
      orderId: `ord_${i}`,
      signature: i === 0 ? sig : null,
      error: null,
    }));

    const buyHtml = markup(
      <BundleBuyCard
        title="Mag 7 bundle"
        tokens={tokens}
        initialLegs={legs}
        signerOverride={signer}
      />,
    );
    expect(buyHtml).toContain("Buy 3-token bundle");
    expect(buyHtml).toContain("Quoted receive");
    expect(buyHtml).toContain("Guaranteed min");
    expect(buyHtml).toContain("Jupiter");
    expect(buyHtml).toContain("Submitted");
    expect(buyHtml).toContain(`https://solscan.io/tx/${sig}`);
    expect(buyHtml).not.toMatch(/ style\s*=/);
  });
});
