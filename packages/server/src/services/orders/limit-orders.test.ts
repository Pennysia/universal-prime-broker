import { base58Decode } from "@upb/core/model/base58";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0 } from "@upb/solana/tx/compile";
import { unsignedTransaction } from "@upb/solana/tx/serialize";
import type { Address } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import {
  buildSpotLimitCancel,
  buildSpotLimitOrder,
  fetchSpotLimitOrders,
  submitSpotLimitOrder,
} from "./limit-orders";
import { createLimitTicketStore, inspectLimitWire } from "./limit-verify";

const WALLET = testKeypair(81);
const OTHER = testKeypair(82);
const BLOCKHASH = "11111111111111111111111111111111";

function buildTestUnsigned(payer: Address, program: Address, data: Uint8Array): Uint8Array {
  const compiled = compileV0({
    payer,
    instructions: [
      {
        programAddress: program,
        accounts: [{ address: payer, role: "ws" }],
        data,
      },
    ],
    blockhash: BLOCKHASH,
    tables: [],
    keepStatic: new Set([payer, program]),
  });
  return unsignedTransaction(compiled.message);
}

describe("Jupiter Trigger Spot Limit Order pipeline", () => {
  it("inspectTriggerTransaction refuses token approvals (Rule 8) and mismatched fee payers", () => {
    const walletAddr = WALLET.wallet as string as Address;
    const otherAddr = OTHER.wallet as string as Address;
    const approveWire = buildTestUnsigned(walletAddr, TOKEN_PROGRAM, Uint8Array.from([4, 1, 0, 0]));
    expect(() => inspectLimitWire(approveWire, walletAddr)).toThrow(/approvals/i);

    const safeWire = buildTestUnsigned(
      otherAddr,
      "11111111111111111111111111111111" as Address,
      Uint8Array.from([0]),
    );
    expect(() => inspectLimitWire(safeWire, walletAddr)).toThrow(/fee payer/i);
  });

  it("builds, verifies exact bytes, submits via /execute, and refuses tamper or replay", async () => {
    const clock = fixedClock();
    const store = createLimitTicketStore(clock);
    const walletAddr = WALLET.wallet as string as Address;
    const unsigned = buildTestUnsigned(
      walletAddr,
      "11111111111111111111111111111111" as Address,
      Uint8Array.from([1, 2, 3]),
    );
    const b64 = Buffer.from(unsigned).toString("base64");
    let executedReqId: string | null = null;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/createOrder")) {
        return new Response(
          JSON.stringify({
            order: "OrderKey11111111111111111111111111111111111",
            transaction: b64,
            requestId: "req_123",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/execute")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { requestId: string };
        executedReqId = body.requestId;
        return new Response(
          JSON.stringify({ status: "Success", signature: "5jSigTest111111111111111111" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/cancelOrder")) {
        return new Response(JSON.stringify({ transaction: b64, requestId: "req_cancel_1" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/getTriggerOrders")) {
        return new Response(
          JSON.stringify({
            orders: [
              {
                orderKey: "OrderKey11111111111111111111111111111111111",
                inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                outputMint: "So11111111111111111111111111111111111111112",
                rawMakingAmount: "100000000",
                rawTakingAmount: "1000000000",
                status: "Open",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const deps = {
      fetchFn: fakeFetch,
      rpc: { sendTransaction: async () => "rpcFallbackSig" },
      clock,
      log: captureLog(),
      random: (n: number) => new Uint8Array(n).fill(7),
    };

    const built = await buildSpotLimitOrder(
      deps,
      store,
      {
        wallet: WALLET.wallet,
        inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        outputMint: "So11111111111111111111111111111111111111112",
        makingAmount: "100000000",
        takingAmount: "1000000000",
      },
      new AbortController().signal,
    );
    expect(built.kind).toBe("create");
    expect(built.ticketId.startsWith("sl_")).toBe(true);

    // Tampered signature must be refused before submit.
    const tampered = Uint8Array.from(unsigned);
    tampered[1] = 0xab;
    await expect(
      submitSpotLimitOrder(
        deps,
        store,
        built.ticketId,
        Buffer.from(tampered).toString("base64"),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "signature_invalid" });

    // Valid wallet signature over exact stored message bytes succeeds.
    const msgBytes = unsigned.subarray(65);
    const sig = WALLET.sign(msgBytes);
    const signed = Uint8Array.from(unsigned);
    signed.set(sig, 1);
    const submitted = await submitSpotLimitOrder(
      deps,
      store,
      built.ticketId,
      Buffer.from(signed).toString("base64"),
      new AbortController().signal,
    );
    expect(submitted.status).toBe("confirmed");
    expect(executedReqId).toBe("req_123");

    // Single-use ticket rejects replay.
    await expect(
      submitSpotLimitOrder(
        deps,
        store,
        built.ticketId,
        Buffer.from(signed).toString("base64"),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "order_state" });

    // Cancel build & active list work cleanly.
    const cancelTicket = await buildSpotLimitCancel(
      deps,
      store,
      { wallet: WALLET.wallet, orderKey: "OrderKey11111111111111111111111111111111111" },
      new AbortController().signal,
    );
    expect(cancelTicket.kind).toBe("cancel");
    expect(base58Decode(WALLET.wallet)).not.toBeNull();

    const active = await fetchSpotLimitOrders(deps, WALLET.wallet, new AbortController().signal);
    expect(active).toHaveLength(1);
    expect(active[0]?.makingAmount).toBe("100000000");
  });
});
