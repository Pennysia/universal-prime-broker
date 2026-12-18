import { secret } from "@upb/config/secret";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { createBridgeDepositAddress, fetchBridgeStatus } from "./deposit-address";

const SOL_WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const EVM_REFUND = "0x1111111111111111111111111111111111111111";
const EVM_DEPOSIT = "0x2222222222222222222222222222222222222222";

describe("intents deposit-address & live bridge status", () => {
  it("fails closed without RELAY_API_KEY and extracts deterministic deposit address when configured", async () => {
    const clock = fixedClock();
    await expect(
      createBridgeDepositAddress(
        { fetchFn: async () => new Response("{}"), clock, relayApiKey: null },
        { fromChain: "base", amount: "100000000", recipient: SOL_WALLET, refundTo: EVM_REFUND },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/not configured/i);

    let capturedHeader: string | null = null;
    const res = await createBridgeDepositAddress(
      {
        clock,
        relayApiKey: secret("test-relay-key"),
        fetchFn: async (_u, init) => {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          capturedHeader = headers["x-api-key"] ?? null;
          return new Response(
            JSON.stringify({
              steps: [{ requestId: "0xabc1234567890abcdef", depositAddress: EVM_DEPOSIT }],
              details: { currencyOut: { amount: "99650000" }, timeEstimate: 12 },
              fees: { relayer: { amountUsd: "0.25" }, gas: { amountUsd: "0.10" } },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        },
      },
      { fromChain: "base", amount: "100000000", recipient: SOL_WALLET, refundTo: EVM_REFUND },
      new AbortController().signal,
    );
    expect(capturedHeader).toBe("test-relay-key");
    expect(res.depositAddress).toBe(EVM_DEPOSIT);
    expect(res.expectedOutRaw).toBe("99650000");
    expect(res.feeUsd).toBe("0.35");
    expect(res.etaSec).toBe(12);
  });

  it("normalizes Relay v3 settlement status responses", async () => {
    const status = await fetchBridgeStatus(
      {
        clock: fixedClock(),
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              status: "success",
              inTxHashes: ["0xaaa"],
              txHashes: ["5SolTxHash"],
              revertReason: null,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      },
      { solver: "relay", requestId: "0xabc1234567890abcdef" },
      new AbortController().signal,
    );
    expect(status.status).toBe("success");
    expect(status.outTxHash).toBe("5SolTxHash");
  });

  it("refuses unsafe Relay responses lacking explicit depositAddress or returning token/zero address", async () => {
    const clock = fixedClock();
    const cases = [
      // Missing depositAddress with only ERC-20 approve/tx data.to (would burn user USDC)
      {
        steps: [
          {
            id: "approve",
            requestId: "0xabc1234567890abcdef",
            items: [{ data: { to: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" } }],
          },
        ],
      },
      // Zero address
      {
        steps: [
          {
            id: "deposit",
            requestId: "0xabc1234567890abcdef",
            depositAddress: "0x0000000000000000000000000000000000000000",
          },
        ],
      },
      // Origin Base USDC contract returned as depositAddress
      {
        steps: [
          {
            id: "deposit",
            requestId: "0xabc1234567890abcdef",
            depositAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          },
        ],
      },
    ];
    for (const body of cases) {
      await expect(
        createBridgeDepositAddress(
          {
            clock,
            relayApiKey: secret("test-relay-key"),
            fetchFn: async () =>
              new Response(JSON.stringify(body), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
          },
          { fromChain: "base", amount: "100000000", recipient: SOL_WALLET, refundTo: EVM_REFUND },
          new AbortController().signal,
        ),
      ).rejects.toThrow(/valid deposit address/i);
    }
  });
});
