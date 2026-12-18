import { describe, expect, it } from "vitest";
import type { WalletSigner } from "../../lib/wallet/signing";
import type { PerpExecState } from "./perp-exec";
import {
  computeMarginFundingPlan,
  executeFundAndOpen,
  formatUsdcMicro,
  parseUsdcMicro,
} from "./perp-funding-flow";

describe("perp-funding-flow", () => {
  it("computes exact bigint margin shortfall and funding plans fail-closed", () => {
    expect(parseUsdcMicro("100.25")).toBe(100_250_000n);
    expect(parseUsdcMicro("-5")).toBeNull();
    expect(formatUsdcMicro(25_500_000n)).toBe("25.5");

    // On-chain venues without separate deposit flow stay direct.
    expect(
      computeMarginFundingPlan({
        venue: "jupiter_perps",
        requiredCollateralUsd: "100",
        venueCollateralUsd: "0",
        walletUsdcRaw: 500_000_000n,
      }),
    ).toEqual({ kind: "direct" });

    // CLOB venue already funded -> ready.
    expect(
      computeMarginFundingPlan({
        venue: "pacifica",
        requiredCollateralUsd: "100",
        venueCollateralUsd: "150",
        walletUsdcRaw: 50_000_000n,
      }),
    ).toEqual({ kind: "ready", venueMarginUsd: "150", walletUsdcUsd: "50" });

    // CLOB venue needs +75 USDC and wallet holds 200 USDC -> fund_and_open.
    expect(
      computeMarginFundingPlan({
        venue: "pacifica",
        requiredCollateralUsd: "100",
        venueCollateralUsd: "25",
        walletUsdcRaw: 200_000_000n,
      }),
    ).toEqual({
      kind: "fund_and_open",
      shortfallUsd: "75",
      venueMarginUsd: "25",
      walletUsdcUsd: "200",
    });

    // CLOB venue needs +75 USDC but wallet only holds 30 USDC -> insufficient_wallet.
    expect(
      computeMarginFundingPlan({
        venue: "bulk",
        requiredCollateralUsd: "100",
        venueCollateralUsd: "25",
        walletUsdcRaw: 30_000_000n,
      }),
    ).toEqual({
      kind: "insufficient_wallet",
      shortfallUsd: "75",
      venueMarginUsd: "25",
      walletUsdcUsd: "30",
    });
  });

  it("orchestrates Deposit -> Open sequentially and halts fail-closed if Deposit fails", async () => {
    const calls: string[] = [];
    const states: PerpExecState[] = [];
    const signer: WalletSigner = {
      address: "11111111111111111111111111111112" as never,
      signTransaction: async (wire) => wire,
      signAllTransactions: async (items) => items.map((i) => i.wire),
      signMessage: async () => new Uint8Array(64).fill(1),
    };
    const okFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/build")) {
        const body = JSON.parse(String(init?.body)) as { action: string };
        calls.push(`build:${body.action}`);
        return new Response(
          JSON.stringify({
            orderId: `ord_${body.action}`,
            venue: "pacifica",
            action: body.action,
            kind: "message",
            messages: [{ id: "m1", type: "sign", signingBytesB64: "AAAA", summary: body.action }],
            expiresAt: Date.now() + 60_000,
            review: {
              venue: "pacifica",
              action: body.action,
              symbol: "SOL",
              side: "long",
              collateralUsd: "75",
              sizeUsd: "375",
              sizeBase: "6",
              leverage: 5,
              entryPriceUsd: "62.5",
              estFeeUsd: "0.15",
              estLiquidationPriceUsd: "50",
              summary: `${body.action} ok`,
            },
          }),
          { status: 200 },
        );
      }
      calls.push(`submit:${url.split("/").at(-2)}`);
      return new Response(
        JSON.stringify({
          orderId: "ord_open",
          venue: "pacifica",
          status: "submitted",
          venueOrderId: "v1",
          signature: "sig1",
        }),
        { status: 200 },
      );
    };

    const res = await executeFundAndOpen(
      {
        venue: "pacifica",
        action: "deposit",
        symbol: "SOL",
        collateralUsd: "75",
        wallet: signer.address,
      },
      {
        venue: "pacifica",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: signer.address,
      },
      signer,
      (s) => states.push(s),
      okFetch,
    );
    expect(res?.status).toBe("submitted");
    expect(calls).toEqual(["build:deposit", "submit:ord_deposit", "build:open", "submit:ord_open"]);
    expect(states.some((s) => s.phase === "building" && s.label.startsWith("Step 1/2"))).toBe(true);
    expect(states.some((s) => s.phase === "building" && s.label.startsWith("Step 2/2"))).toBe(true);

    // Fail-closed halt on Step 1 failure (never builds Step 2).
    const failCalls: string[] = [];
    const failRes = await executeFundAndOpen(
      {
        venue: "pacifica",
        action: "deposit",
        symbol: "SOL",
        collateralUsd: "75",
        wallet: signer.address,
      },
      {
        venue: "pacifica",
        action: "open",
        symbol: "SOL",
        side: "long",
        collateralUsd: "100",
        leverage: 5,
        wallet: signer.address,
      },
      signer,
      () => {},
      async (input, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { action?: string };
        failCalls.push(body.action ?? String(input));
        return new Response(JSON.stringify({ error: { message: "deposit rejected" } }), {
          status: 400,
        });
      },
    );
    expect(failRes).toBeNull();
    expect(failCalls).toEqual(["deposit"]);
  });
});
