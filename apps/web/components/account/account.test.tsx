import { encodeBase64 } from "@upb/core/contract/transaction";
import { base58Encode } from "@upb/core/model/base58";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import type { Signer } from "../../lib/wallet/store";
import {
  buildWithdraw,
  type DeliverySummaryWire,
  type PortfolioOrdersPageWire,
  parseWithdrawForm,
  signAndSubmitWithdraw,
  type WithdrawBuildWire,
} from "./account-api";
import { DeliveryRecordCard } from "./DeliveryRecordCard";
import { DepositModal } from "./DepositModal";
import { PortfolioOrdersTable } from "./PortfolioOrdersTable";
import { QrSvg } from "./QrSvg";
import { encodeQrMatrix, qrFormatBitsLMask0, qrModule } from "./qr-matrix";
import { WithdrawModal } from "./WithdrawModal";

function requireToken(symbol: string) {
  const token = REVIEWED_TOKENS.find((t) => t.symbol === symbol);
  if (token === undefined) throw new Error(`missing reviewed token ${symbol}`);
  return token;
}

const SENDER = testKeypair(41);
const RECIPIENT = testKeypair(42);
const SOL_TOKEN = requireToken("SOL");
const USDC_TOKEN = requireToken("USDC");
const NOOP = () => {};

function makeUnsignedTx(message: Uint8Array): Uint8Array {
  const wire = new Uint8Array(65 + message.length);
  wire[0] = 1;
  wire.set(message, 65);
  return wire;
}

function sampleTicket(overrides: Partial<WithdrawBuildWire["summary"]> = {}): {
  ticket: WithdrawBuildWire;
  unsignedBytes: Uint8Array;
  message: Uint8Array;
} {
  const message = Uint8Array.from([0x80, 1, 0, 1, 9, 8, 7, 6]);
  const unsignedBytes = makeUnsignedTx(message);
  return {
    message,
    unsignedBytes,
    ticket: {
      ticketId: "w_testTicket1234",
      messageBase64: encodeBase64(message),
      transactionBase64: encodeBase64(unsignedBytes),
      expiresAt: 1_760_000_045_000,
      lastValidBlockHeight: "320000000",
      summary: {
        wallet: SENDER.wallet,
        recipient: RECIPIENT.wallet,
        mint: USDC_TOKEN.mint,
        amount: "125500000",
        decimals: USDC_TOKEN.decimals,
        isNativeSol: false,
        createRecipientAta: true,
        estimatedFeeLamports: "5000",
        recipientRentLamports: "2039280",
        ...overrides,
      },
    },
  };
}

describe("encodeQrMatrix", () => {
  it("is deterministic and selects Version 3-L (29x29) for Solana addresses and 4-L (33x33) for longer strings", () => {
    const first = encodeQrMatrix(SENDER.wallet);
    const second = encodeQrMatrix(SENDER.wallet);
    expect(first).toEqual(second);
    expect(first.version).toBe(3);
    expect(first.size).toBe(29);
    expect(first.modules).toHaveLength(29 * 29);

    const longUri = `solana:${SENDER.wallet}?label=PennysiaDeposit`;
    const v4 = encodeQrMatrix(longUri);
    expect(v4.version).toBe(4);
    expect(v4.size).toBe(33);
    expect(v4.modules).toHaveLength(33 * 33);

    expect(() => encodeQrMatrix("")).toThrow(RangeError);
    expect(() => encodeQrMatrix("a".repeat(79))).toThrow(RangeError);
  });

  it("places 7x7 finder patterns, separators, timing patterns, alignment, dark module, and format word", () => {
    const m = encodeQrMatrix(SENDER.wallet);
    const { size } = m;
    expect(qrFormatBitsLMask0()).toBe(0x77c4);

    // All three 7x7 finder patterns: outer dark ring, middle light ring, 3x3 dark core.
    const corners: readonly [number, number][] = [
      [0, 0],
      [0, size - 7],
      [size - 7, 0],
    ];
    for (const [top, left] of corners) {
      for (let r = 0; r < 7; r += 1) {
        for (let c = 0; c < 7; c += 1) {
          const dist = Math.max(Math.abs(r - 3), Math.abs(c - 3));
          expect(qrModule(m, top + r, left + c)).toBe(dist !== 2);
        }
      }
    }
    // White separator around top-left finder.
    for (let i = 0; i <= 7; i += 1) {
      expect(qrModule(m, 7, i)).toBe(false);
      expect(qrModule(m, i, 7)).toBe(false);
    }
    // Timing patterns on row 6 and column 6.
    for (let i = 8; i < size - 8; i += 1) {
      expect(qrModule(m, 6, i)).toBe(i % 2 === 0);
      expect(qrModule(m, i, 6)).toBe(i % 2 === 0);
    }
    // Alignment pattern center (22, 22) for Version 3.
    expect(qrModule(m, 22, 22)).toBe(true);
    expect(qrModule(m, 21, 22)).toBe(false);
    expect(qrModule(m, 20, 22)).toBe(true);
    // Fixed dark module at (size - 8, 8).
    expect(qrModule(m, size - 8, 8)).toBe(true);
  });
});

describe("QrSvg", () => {
  it("renders pure SVG rect modules with quiet zone and zero inline styles", () => {
    const html = markup(<QrSvg value={SENDER.wallet} label="Wallet QR" />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Wallet QR"');
    expect(html).toContain('viewBox="0 0 37 37"');
    expect(html).toContain('shape-rendering="crispEdges"');
    expect(html.match(/<rect /g)?.length ?? 0).toBeGreaterThan(200);
    expect(html).not.toMatch(/ style\s*=/);

    const fallback = markup(<QrSvg value="" />);
    expect(fallback).toContain("cannot be encoded");
  });
});

describe("DepositModal", () => {
  it("opens straight on Crypto QR when no Privy funding is active, and renders multi-rail methods & Cash provider grid when Privy funding is enabled", () => {
    expect(markup(<DepositModal open={false} address={SENDER.wallet} onClose={NOOP} />)).toBe("");

    const cryptoOnly = markup(<DepositModal open address={SENDER.wallet} onClose={NOOP} />);
    expect(cryptoOnly).toContain("<dialog");
    expect(cryptoOnly).toContain('aria-modal="true"');
    expect(cryptoOnly).toContain("Deposit crypto");
    expect(cryptoOnly).toContain(SENDER.wallet.slice(0, 4));
    expect(cryptoOnly).toContain("Copy address");
    expect(cryptoOnly).toContain("Solana network only.");
    expect(cryptoOnly).toContain("Your address");
    expect(cryptoOnly).toContain("<circle");
    expect(cryptoOnly).toContain('viewBox="0 0 37 37"');
    expect(cryptoOnly).toContain('viewBox="0 0 398 312"');
    expect(cryptoOnly).not.toMatch(/ style\s*=/);

    const fakeFunding = {
      environment: "sandbox" as const,
      buyWithCard: async () => "done" as const,
      cashProviders: async () => [],
      cashCheckout: async () => ({ ok: false as const, reason: "unavailable" as const }),
      depositByBank: null,
    };
    const methodsHtml = markup(
      <DepositModal open address={SENDER.wallet} onClose={NOOP} funding={fakeFunding} />,
    );
    expect(methodsHtml).toContain(">Deposit<");
    expect(methodsHtml).toContain(">Crypto<");
    expect(methodsHtml).toContain(">Cash<");
    expect(methodsHtml).toContain("Buy USDC with your card");
    expect(methodsHtml).toContain(">Bank transfer<");
    expect(methodsHtml).toContain("Coming soon");
    expect(methodsHtml).toContain("/brand/providers/stripe.png");
    expect(methodsHtml).not.toMatch(/ style\s*=/);

    const cashHtml = markup(
      <DepositModal
        open
        address={SENDER.wallet}
        onClose={NOOP}
        funding={fakeFunding}
        initialView="cash"
      />,
    );
    expect(cashHtml).toContain("Deposit cash");
    expect(cashHtml).toContain(">Stripe<");
    expect(cashHtml).toContain(">In app<");
    expect(cashHtml).toContain(">Mercuryo<");
    expect(cashHtml).toContain(">MoonPay<");
    expect(cashHtml).toContain("Card · Apple Pay · Google Pay");
    expect(cashHtml).not.toMatch(/ style\s*=/);
  });
});

describe("WithdrawModal and sign-only flow", () => {
  it("parses exact bigint decimal amounts and rejects invalid inputs", () => {
    const okSol = parseWithdrawForm({
      wallet: SENDER.wallet,
      recipient: RECIPIENT.wallet,
      amountText: "1.250000001",
      token: SOL_TOKEN,
    });
    expect(okSol.ok).toBe(true);
    if (okSol.ok) expect(okSol.value.amountRaw).toBe("1250000001");

    const tooManyDecimals = parseWithdrawForm({
      wallet: SENDER.wallet,
      recipient: RECIPIENT.wallet,
      amountText: "1.0000001",
      token: USDC_TOKEN,
    });
    expect(tooManyDecimals.ok).toBe(false);

    const selfSend = parseWithdrawForm({
      wallet: SENDER.wallet,
      recipient: SENDER.wallet,
      amountText: "1",
      token: SOL_TOKEN,
    });
    expect(selfSend.ok).toBe(false);

    const zero = parseWithdrawForm({
      wallet: SENDER.wallet,
      recipient: RECIPIENT.wallet,
      amountText: "0",
      token: SOL_TOKEN,
    });
    expect(zero.ok).toBe(false);
  });

  it("renders form, verified review (with ATA rent), and submitted Solscan link with zero inline styles", () => {
    const formHtml = markup(<WithdrawModal open walletAddress={SENDER.wallet} onClose={NOOP} />);
    expect(formHtml).toContain("<dialog");
    expect(formHtml).toContain("Withdraw funds");
    expect(formHtml).toContain("SOL — Solana");
    expect(formHtml).toContain("USDC — USD Coin");
    expect(formHtml).toContain("Review withdrawal");
    expect(formHtml).not.toMatch(/ style\s*=/);

    const { ticket, unsignedBytes, message } = sampleTicket();
    const reviewHtml = markup(
      <WithdrawModal
        open
        walletAddress={SENDER.wallet}
        onClose={NOOP}
        initialStep={{ kind: "review", ticket, unsignedBytes }}
      />,
    );
    expect(reviewHtml).toContain("125.5 USDC");
    expect(reviewHtml).toContain(RECIPIENT.wallet);
    expect(reviewHtml).toContain("0.000005 SOL");
    expect(reviewHtml).toContain("Recipient ATA creation rent");
    expect(reviewHtml).toContain("0.00203928 SOL");
    expect(reviewHtml).toContain("Sign &amp; withdraw");
    expect(reviewHtml).not.toMatch(/ style\s*=/);

    const sig = base58Encode(SENDER.sign(message));
    const doneHtml = markup(
      <WithdrawModal
        open
        walletAddress={SENDER.wallet}
        onClose={NOOP}
        initialStep={{ kind: "submitted", ticket, signature: sig }}
      />,
    );
    expect(doneHtml).toContain("Withdrawal submitted");
    expect(doneHtml).toContain(`https://solscan.io/tx/${sig}`);
    expect(doneHtml).toContain("View on Solscan");
    expect(doneHtml).not.toMatch(/ style\s*=/);
  });

  it("builds, checks exact message bytes, signs via wallet Signer, and submits to /api/v1/withdraw/submit", async () => {
    const { ticket, unsignedBytes, message } = sampleTicket();
    const calls: { url: string; body: unknown }[] = [];
    const expectedSigBytes = SENDER.sign(message);
    const expectedSigB58 = base58Encode(expectedSigBytes);

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ url, body });
      if (url === "/api/v1/withdraw/build") {
        return new Response(JSON.stringify(ticket), { status: 200 });
      }
      if (url === "/api/v1/withdraw/submit") {
        return new Response(JSON.stringify({ signature: expectedSigB58, status: "submitted" }), {
          status: 200,
        });
      }
      return new Response("not found", { status: 404 });
    };

    const form = parseWithdrawForm({
      wallet: SENDER.wallet,
      recipient: RECIPIENT.wallet,
      amountText: "125.5",
      token: USDC_TOKEN,
    });
    expect(form.ok).toBe(true);
    if (!form.ok) return;

    const built = await buildWithdraw(form.value, fakeFetch);
    expect(built.ticket.ticketId).toBe(ticket.ticketId);
    expect(built.unsignedBytes).toEqual(unsignedBytes);

    let signedCalledWith: Uint8Array | null = null;
    const signer: Signer = {
      address: SENDER.wallet,
      async signTransaction(tx) {
        signedCalledWith = tx;
        const signed = new Uint8Array(tx);
        signed.set(expectedSigBytes, 1);
        return signed;
      },
    };
    const submitted = await signAndSubmitWithdraw(
      { ticket: built.ticket, unsignedBytes: built.unsignedBytes, signer },
      fakeFetch,
    );
    expect(signedCalledWith).toEqual(unsignedBytes);
    expect(submitted.signature).toBe(expectedSigB58);
    expect(calls.map((c) => c.url)).toEqual(["/api/v1/withdraw/build", "/api/v1/withdraw/submit"]);

    // Tampered transactionBase64 (message bytes differ from messageBase64) must fail closed before signing.
    const tampered = new Uint8Array(unsignedBytes);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    const badFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ ...ticket, transactionBase64: encodeBase64(tampered) }), {
        status: 200,
      });
    await expect(buildWithdraw(form.value, badFetch)).rejects.toThrow("does not match");
  });
});

describe("PortfolioOrdersTable", () => {
  it("renders recent orders, state badges, bigint outputs, order links, and Export CSV link", () => {
    const page: PortfolioOrdersPageWire = {
      wallet: SENDER.wallet,
      total: 2,
      limit: 25,
      offset: 0,
      hasMore: false,
      orders: [
        {
          orderId: "ord_landed_1",
          state: "landed",
          taker: SENDER.wallet,
          provider: "jupiter",
          terms: {
            sell: { mint: SOL_TOKEN.mint, raw: "2000000000" },
            minOut: { mint: USDC_TOKEN.mint, raw: "396000000" },
            expectedOut: { mint: USDC_TOKEN.mint, raw: "400000000" },
          },
          signature: "sig1",
          createdAt: 1_760_000_000_000,
          settledAt: 1_760_000_005_000,
          receipt: {
            orderId: "ord_landed_1",
            row: { landedNet: "401250000" },
          },
        },
        {
          orderId: "ord_failed_2",
          state: "failed",
          taker: SENDER.wallet,
          provider: "raydium",
          terms: {
            sell: { mint: USDC_TOKEN.mint, raw: "50000000" },
            minOut: { mint: SOL_TOKEN.mint, raw: "240000000" },
            expectedOut: { mint: SOL_TOKEN.mint, raw: "250000000" },
          },
          signature: null,
          createdAt: 1_760_000_100_000,
          settledAt: null,
          receipt: null,
        },
      ],
    };

    const html = markup(<PortfolioOrdersTable wallet={SENDER.wallet} initialData={page} />);
    expect(html).toContain("Order history");
    expect(html).toContain("2 orders");
    expect(html).toContain(
      `href="/api/v1/portfolio/${encodeURIComponent(SENDER.wallet)}/orders?format=csv&amp;limit=100"`,
    );
    expect(html).toContain("Export CSV");
    expect(html).toContain("SOL → USDC");
    expect(html).toContain("Jupiter");
    expect(html).toContain("Landed");
    expect(html).toContain("401.25 USDC");
    expect(html).toContain('href="/order/ord_landed_1"');
    expect(html).toContain("Raydium");
    expect(html).toContain("Failed");
    expect(html).toContain("0.25 SOL");
    expect(html).toContain('href="/order/ord_failed_2"');
    expect(html).toContain("UTC</time>");
    expect(html).not.toMatch(/ style\s*=/);

    const emptyHtml = markup(
      <PortfolioOrdersTable
        wallet={SENDER.wallet}
        initialData={{ ...page, total: 0, orders: [] }}
      />,
    );
    expect(emptyHtml).toContain("No swap orders yet");
    expect(emptyHtml).toContain("Export CSV");
  });
});

describe("DeliveryRecordCard", () => {
  it("renders populated global and provider-specific accuracy stats without inline styles", () => {
    const summary: DeliverySummaryWire = {
      global: {
        fillCount: 42,
        medianLandedVsQuotedBps: 4,
        p95LandedVsQuotedBps: 18,
        positiveSlippageRateBps: 6250,
        beatQuoteRateBps: 8750,
        positiveSlippageRate: 0.625,
        beatQuoteRate: 0.875,
      },
      providers: {
        jupiter: {
          fillCount: 30,
          medianLandedVsQuotedBps: 5,
          p95LandedVsQuotedBps: 20,
          positiveSlippageRateBps: 7000,
          beatQuoteRateBps: 9000,
          positiveSlippageRate: 0.7,
          beatQuoteRate: 0.9,
        },
        raydium: {
          fillCount: 12,
          medianLandedVsQuotedBps: -2,
          p95LandedVsQuotedBps: 6,
          positiveSlippageRateBps: 4166,
          beatQuoteRateBps: 7500,
          positiveSlippageRate: 0.4166,
          beatQuoteRate: 0.75,
        },
      },
      sinceMs: null,
    };

    const globalHtml = markup(<DeliveryRecordCard initialSummary={summary} />);
    expect(globalHtml).toContain("Delivery track record");
    expect(globalHtml).toContain("All providers");
    expect(globalHtml).toContain(">42<");
    expect(globalHtml).toContain("+4 bps");
    expect(globalHtml).toContain("+18 bps");
    expect(globalHtml).toContain("87.5%");
    expect(globalHtml).toContain('href="/providers/jupiter"');
    expect(globalHtml).toContain('href="/providers/raydium"');
    expect(globalHtml).not.toMatch(/ style\s*=/);

    const providerHtml = markup(<DeliveryRecordCard provider="raydium" initialSummary={summary} />);
    expect(providerHtml).toContain("Raydium delivery track record");
    expect(providerHtml).toContain(">12<");
    expect(providerHtml).toContain("−2 bps");
    expect(providerHtml).toContain("+6 bps");
    expect(providerHtml).toContain("75.0%");
    expect(providerHtml).not.toMatch(/ style\s*=/);
  });

  it("renders an explicit empty state when 0 fills have landed and never fabricates stats", () => {
    const empty: DeliverySummaryWire = {
      global: {
        fillCount: 0,
        medianLandedVsQuotedBps: null,
        p95LandedVsQuotedBps: null,
        positiveSlippageRateBps: null,
        beatQuoteRateBps: null,
        positiveSlippageRate: null,
        beatQuoteRate: null,
      },
      providers: {},
      sinceMs: null,
    };

    const html = markup(<DeliveryRecordCard initialSummary={empty} />);
    expect(html).toContain("No landed fills tracked yet");
    expect(html).not.toContain("0 bps");
    expect(html).not.toContain("0.0%");
    expect(html).not.toMatch(/ style\s*=/);

    const missingProviderHtml = markup(
      <DeliveryRecordCard provider="hashflow" initialSummary={empty} />,
    );
    expect(missingProviderHtml).toContain("Hashflow delivery track record");
    expect(missingProviderHtml).toContain("No landed fills tracked yet");
  });
});
