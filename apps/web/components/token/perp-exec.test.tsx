import type { UnixMs, Wallet } from "@upb/core/model/amount";
import { describe, expect, it, vi } from "vitest";
import { markup } from "../../lib/ui/testing";
import { WalletError, type WalletSigner } from "../../lib/wallet/signing";
import { PerpTradeBox } from "./PerpTradeBox";
import {
  base64ToBytes,
  bytesToBase64,
  executePerpAction,
  type PerpExecState,
  type PerpsOrderBuildResponse,
} from "./perp-exec";
import type { PerpsPositionItem, PerpsPreviewItem } from "./provider-groups";

const WALLET = "11111111111111111111111111111111" as Wallet;
const EXPIRES = (Date.now() + 60_000) as UnixMs;
const INLINE_ATTR = ["sty", "le="].join("");

const PREVIEW: PerpsPreviewItem = {
  venue: "pacifica",
  symbol: "SOL",
  side: "long",
  sizeUsd: "500.00",
  collateralUsd: "100.00",
  leverage: 5,
  entryPriceUsd: "150.00",
  estLiquidationPriceUsd: "123.00",
  estimatedFeeUsd: "0.25",
  priceImpactBps: 1.2,
  fundingHourlyBps: 0.45,
  carry24hUsd: "0.54",
  allInCostBps: 6.2,
  savingsBpsVsNext: 2.8,
  observedAt: EXPIRES,
};

const POSITION: PerpsPositionItem = {
  venue: "pacifica",
  symbol: "SOL",
  side: "long",
  sizeBase: "3.33",
  entryPriceUsd: "148.00",
  markPriceUsd: "150.00",
  collateralUsd: "100.00",
  unrealizedPnlUsd: "6.66",
  fundingUsd: "-0.12",
  liquidationPriceUsd: "122.00",
  isolated: true,
};

function makeSigner(overrides: Partial<WalletSigner> = {}): WalletSigner {
  return {
    address: WALLET,
    signTransaction: vi.fn(async (wire: Uint8Array) => new Uint8Array([...wire, 99])),
    signMessage: vi.fn(async () => new Uint8Array(64).fill(7)),
    signAllTransactions: vi.fn(async () => []),
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("executePerpAction", () => {
  it("runs Pacifica message build -> signMessage -> submit flow cleanly", async () => {
    const msgBytes = new Uint8Array([123, 34, 97, 34, 58, 49, 125]);
    const built: PerpsOrderBuildResponse = {
      orderId: "perp-msg-1",
      venue: "pacifica",
      action: "open",
      kind: "message",
      messages: [
        {
          id: "m1",
          type: "create_market_order",
          signingBytesB64: bytesToBase64(msgBytes),
          summary: "Long SOL 5x ($500) on Pacifica",
        },
      ],
      expiresAt: EXPIRES,
      review: {
        venue: "pacifica",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        sizeUsd: "500",
        sizeBase: "3.33",
        leverage: 5,
        entryPriceUsd: "150",
        estFeeUsd: "0.25",
        estLiquidationPriceUsd: "123",
        summary: "Long SOL 5x ($500) on Pacifica",
      },
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(built))
      .mockResolvedValueOnce(
        jsonResponse({
          orderId: "perp-msg-1",
          venue: "pacifica",
          status: "submitted",
          venueOrderId: "pf-8821",
          signature: null,
        }),
      );
    const signer = makeSigner();
    const states: PerpExecState[] = [];

    const result = await executePerpAction(
      {
        venue: "pacifica",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: WALLET,
      },
      signer,
      (s) => states.push(s),
      fetchMock,
    );

    expect(result?.venueOrderId).toBe("pf-8821");
    expect(signer.signMessage).toHaveBeenCalledTimes(1);
    const signedInput = (signer.signMessage as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(Array.from(signedInput as Uint8Array)).toEqual(Array.from(msgBytes));
    expect(states.map((s) => s.phase)).toEqual(["building", "signing", "submitting", "done"]);
    const submitInit = fetchMock.mock.calls[1]?.[1];
    const submitted = JSON.parse(String(submitInit?.body)) as {
      signatures: { id: string; signature: string }[];
    };
    expect(submitted.signatures[0]?.id).toBe("m1");
    expect(base64ToBytes(submitted.signatures[0]?.signature ?? "")).toHaveLength(64);
  });

  it("runs transaction build -> signTransaction -> submit flow and handles wallet rejection", async () => {
    const wire = new Uint8Array([1, 2, 3, 4]);
    const built: PerpsOrderBuildResponse = {
      orderId: "perp-tx-1",
      venue: "jupiter_perps",
      action: "open",
      kind: "transaction",
      transactionB64: bytesToBase64(wire),
      messageHash: "abc123",
      expiresAt: EXPIRES,
      review: {
        venue: "jupiter_perps",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        sizeUsd: "500",
        sizeBase: "3.33",
        leverage: 5,
        entryPriceUsd: "150",
        estFeeUsd: "0.30",
        estLiquidationPriceUsd: "124",
        summary: "Long SOL 5x via Jupiter Perps",
      },
    };
    const sigStr = "5".repeat(88);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(built))
      .mockResolvedValueOnce(
        jsonResponse({
          orderId: "perp-tx-1",
          venue: "jupiter_perps",
          status: "submitted",
          venueOrderId: null,
          signature: sigStr,
        }),
      );
    const signer = makeSigner();
    const states: PerpExecState[] = [];

    const res = await executePerpAction(
      {
        venue: "jupiter_perps",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: WALLET,
      },
      signer,
      (s) => states.push(s),
      fetchMock,
    );
    expect(res?.signature).toBe(sigStr);
    expect(signer.signTransaction).toHaveBeenCalledTimes(1);
    expect(states[states.length - 1]?.phase).toBe("done");

    const rejectStates: PerpExecState[] = [];
    const rejected = await executePerpAction(
      {
        venue: "jupiter_perps",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: WALLET,
      },
      makeSigner({
        signTransaction: vi.fn(async () => {
          throw new WalletError("rejected");
        }),
      }),
      (s) => rejectStates.push(s),
      vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse(built)),
    );
    expect(rejected).toBeNull();
    expect(rejectStates[rejectStates.length - 1]?.phase).toBe("error");
  });
});

describe("PerpTradeBox execution UI", () => {
  it("renders Sign in CTA disconnected, Long/Deposit/Close connected, and submitted receipt without inline styles", () => {
    const baseProps = {
      symbol: "SOL",
      side: "buy" as const,
      leverage: 5,
      collateralUsd: "100",
      previews: [PREVIEW],
      selectedVenue: "pacifica" as const,
      guardrails: {
        perpsEnabled: true,
        allowedVenues: ["pacifica", "phoenix", "jupiter_perps"] as const,
        maxLeverage: 20,
        minLeverage: 2,
        maxNotionalUsd: 25_000,
        maxMarketAgeMs: 60_000,
      },
      loading: false,
      error: null,
      positions: [POSITION],
      onCollateralChange: () => undefined,
      onSelectVenue: () => undefined,
      onConnect: () => undefined,
      onSubmitOrder: () => undefined,
      onDeposit: () => undefined,
      onClosePosition: () => undefined,
      onDismissExec: () => undefined,
    };

    const disconnectedHtml = markup(
      <PerpTradeBox {...baseProps} connected={false} execState={{ phase: "idle" }} />,
    );
    expect(disconnectedHtml).toContain("Sign in to trade");
    expect(disconnectedHtml).not.toContain(INLINE_ATTR);

    const connectedHtml = markup(
      <PerpTradeBox
        {...baseProps}
        connected={true}
        execState={{
          phase: "done",
          action: "open",
          venue: "pacifica",
          orderId: "perp-1",
          status: "submitted",
          signature: "5".repeat(88),
          venueOrderId: null,
          summary: "Long SOL 5x ($500) on Pacifica",
        }}
      />,
    );
    expect(connectedHtml).toContain("Long SOL 5x via Pacifica");
    expect(connectedHtml).toContain("Deposit 100 USDC to Pacifica");
    expect(connectedHtml).toContain(">Close</button>");
    expect(connectedHtml).toContain("Order submitted!");
    expect(connectedHtml).toContain("View on Solscan");
    expect(connectedHtml).not.toContain(INLINE_ATTR);
  });
});
