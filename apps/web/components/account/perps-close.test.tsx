import { encodeBase64 } from "@upb/core/contract/transaction";
import { base58Encode } from "@upb/core/model/base58";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { WalletError, type WalletSigner } from "../../lib/wallet/signing";
import { PortfolioPerpsSection } from "./PortfolioPerpsSection";
import type { PerpsAccountPositionWire, PerpsAccountWire } from "./perps-account-api";
import { closePerpPosition, type PerpsClosePhase } from "./perps-close";

const WALLET = testKeypair(72);

const PACIFICA_POS: PerpsAccountPositionWire = {
  venue: "pacifica",
  symbol: "SOL",
  side: "long",
  sizeBase: "5",
  entryPriceUsd: "180.00",
  markPriceUsd: "192.50",
  collateralUsd: "200.00",
  unrealizedPnlUsd: "62.50",
  fundingUsd: "-1.25",
  liquidationPriceUsd: "145.00",
  isolated: false,
};

const JUPITER_POS: PerpsAccountPositionWire = {
  venue: "jupiter_perps",
  symbol: "BTC",
  side: "short",
  sizeBase: "0.05",
  entryPriceUsd: "95000.00",
  markPriceUsd: "94200.00",
  collateralUsd: "500.00",
  unrealizedPnlUsd: "40.00",
  fundingUsd: "0.50",
  liquidationPriceUsd: "104000.00",
  isolated: true,
};

function makeSigner(overrides: Partial<WalletSigner> = {}): WalletSigner {
  return {
    address: WALLET.wallet,
    async signTransaction(wire) {
      const signed = new Uint8Array(wire);
      signed.set(WALLET.sign(wire.subarray(65)), 1);
      return signed;
    },
    async signMessage(message) {
      return WALLET.sign(message);
    },
    async signAllTransactions(items) {
      return items.map((i) => i.wire);
    },
    ...overrides,
  };
}

describe("closePerpPosition non-custodial flow", () => {
  it("closes a Pacifica message-based position via build -> signMessage -> submit", async () => {
    const signingBytes = new TextEncoder().encode('{"action":"close","symbol":"SOL"}');
    const phases: PerpsClosePhase[] = [];
    const requests: { url: string; body: unknown }[] = [];

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      requests.push({ url, body });

      if (url === "/api/v1/perps/orders/build") {
        return new Response(
          JSON.stringify({
            orderId: "perp_close_1",
            venue: "pacifica",
            action: "close",
            kind: "message",
            messages: [
              {
                id: "msg_1",
                type: "create_market_order",
                signingBytesB64: encodeBase64(signingBytes),
                summary: "Reduce-only close SOL",
              },
            ],
            expiresAt: 1_760_000_300_000,
          }),
          { status: 200 },
        );
      }
      if (url === "/api/v1/perps/orders/perp_close_1/submit") {
        return new Response(
          JSON.stringify({
            orderId: "perp_close_1",
            venue: "pacifica",
            status: "filled",
            venueOrderId: "pac-ord-999",
            signature: null,
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const result = await closePerpPosition({
      position: PACIFICA_POS,
      signer: makeSigner(),
      fetchFn: fakeFetch,
      onPhase: (p) => phases.push(p),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe("filled");
      expect(result.venueOrderId).toBe("pac-ord-999");
    }
    expect(phases).toEqual(["building", "signing", "submitting"]);
    expect(requests[0]).toEqual({
      url: "/api/v1/perps/orders/build",
      body: {
        venue: "pacifica",
        action: "close",
        symbol: "SOL",
        side: "long",
        sizeBase: "5",
        isolated: false,
        wallet: WALLET.wallet,
      },
    });
    expect(requests[1]?.url).toBe("/api/v1/perps/orders/perp_close_1/submit");
    const submitBody = requests[1]?.body as { signatures?: { id: string; signature: string }[] };
    expect(submitBody.signatures).toHaveLength(1);
    expect(submitBody.signatures?.[0]?.id).toBe("msg_1");
    expect(submitBody.signatures?.[0]?.signature).toBe(encodeBase64(WALLET.sign(signingBytes)));
  });

  it("closes a transaction-based position via build -> signTransaction -> submit", async () => {
    const wire = new Uint8Array(65 + 8);
    wire[0] = 1;
    wire[65] = 0x80;
    wire[66] = 1;
    const expectedTxSig = base58Encode(WALLET.sign(wire.subarray(65)));

    let receivedSubmit: unknown = null;
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/perps/orders/build") {
        return new Response(
          JSON.stringify({
            orderId: "perp_close_tx_2",
            venue: "jupiter_perps",
            action: "close",
            kind: "transaction",
            transactionB64: encodeBase64(wire),
            expiresAt: 1_760_000_300_000,
          }),
          { status: 200 },
        );
      }
      if (url === "/api/v1/perps/orders/perp_close_tx_2/submit") {
        receivedSubmit = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            orderId: "perp_close_tx_2",
            venue: "jupiter_perps",
            status: "submitted",
            venueOrderId: null,
            signature: expectedTxSig,
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const result = await closePerpPosition({
      position: JUPITER_POS,
      signer: makeSigner(),
      fetchFn: fakeFetch,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.signature).toBe(expectedTxSig);
    }
    expect((receivedSubmit as { signedTransaction?: string })?.signedTransaction).toBeTruthy();
  });

  it("fails closed when the user cancels signing or the server rejects build", async () => {
    const signingBytes = new TextEncoder().encode("close");
    const okBuildFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          orderId: "perp_close_3",
          venue: "pacifica",
          action: "close",
          kind: "message",
          messages: [
            {
              id: "m1",
              type: "create_market_order",
              signingBytesB64: encodeBase64(signingBytes),
              summary: "Close",
            },
          ],
          expiresAt: 1_760_000_300_000,
        }),
        { status: 200 },
      );

    const cancelled = await closePerpPosition({
      position: PACIFICA_POS,
      signer: makeSigner({
        async signMessage() {
          throw new WalletError("rejected");
        },
      }),
      fetchFn: okBuildFetch,
    });
    expect(cancelled.ok).toBe(false);
    if (!cancelled.ok) expect(cancelled.message).toContain("cancelled");

    const errFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: "Simulation failed on venue" } }), {
        status: 422,
      });
    const failed = await closePerpPosition({
      position: PACIFICA_POS,
      signer: makeSigner(),
      fetchFn: errFetch,
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.message).toBe("Simulation failed on venue");
  });
});

describe("PortfolioPerpsSection Close action markup", () => {
  it("renders a Close button alongside Manage / Trade → for every open position without inline styles", () => {
    const account: PerpsAccountWire = {
      wallet: WALLET.wallet,
      totalCollateralUsd: "700.00",
      totalUnrealizedPnlUsd: "102.50",
      positions: [PACIFICA_POS, JUPITER_POS],
      venues: [
        {
          venue: "pacifica",
          ok: true,
          initialized: true,
          collateralUsd: "200.00",
          unrealizedPnlUsd: "62.50",
          positionCount: 1,
        },
      ],
      observedAt: 1_760_000_000_000,
    };

    const html = markup(
      <PortfolioPerpsSection
        connected
        account={account}
        loading={false}
        error={null}
        signerOverride={makeSigner()}
      />,
    );
    expect(html).toContain("SOL-PERP");
    expect(html).toContain("BTC-PERP");
    expect(html).toContain(">Close</button>");
    expect(html).toContain("Manage / Trade →");
    expect(html).toContain('href="/t/SOL?leverage=5"');
    expect(html).toContain('href="/t/cbBTC?leverage=5"');
    expect(html).toContain("Deposit USDC");
    expect(html).toContain("Withdraw");
    expect(html).not.toMatch(/ style\s*=/);

    const phoenixOnly: PerpsAccountWire = {
      ...account,
      positions: [{ ...PACIFICA_POS, venue: "phoenix" }],
    };
    const phoenixHtml = markup(
      <PortfolioPerpsSection
        inline
        connected
        account={phoenixOnly}
        loading={false}
        error={null}
        signerOverride={makeSigner()}
      />,
    );
    expect(phoenixHtml).toContain("Direct close on Phoenix Perps is not supported here");
    expect(phoenixHtml).not.toContain("Deposit USDC");
  });
});
