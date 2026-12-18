import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0 } from "@upb/solana/tx/compile";
import { unsignedTransaction } from "@upb/solana/tx/serialize";
import type { Address } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import {
  buildSpotDcaCancel,
  buildSpotDcaOrder,
  fetchSpotDcaOrders,
  submitSpotDcaOrder,
} from "./dca-orders";
import { createLimitTicketStore } from "./limit-verify";

const WALLET = testKeypair(91);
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

describe("Jupiter Recurring Spot DCA pipeline", () => {
  it("builds, verifies exact bytes, submits via /execute, cancels, and lists active DCAs", async () => {
    const clock = fixedClock();
    const store = createLimitTicketStore(clock);
    const walletAddr = WALLET.wallet as string as Address;
    const unsigned = buildTestUnsigned(
      walletAddr,
      "11111111111111111111111111111111" as Address,
      Uint8Array.from([7, 8, 9]),
    );
    const b64 = Buffer.from(unsigned).toString("base64");
    let lastCreatePayload: Record<string, unknown> | null = null;
    let executedReqId: string | null = null;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/createOrder")) {
        lastCreatePayload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            order: "DcaOrderKey11111111111111111111111111111111",
            transaction: b64,
            requestId: "req_dca_1",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/execute")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { requestId: string };
        executedReqId = body.requestId;
        return new Response(
          JSON.stringify({ status: "Success", signature: "5jDcaSig111111111111111111" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/cancelOrder")) {
        return new Response(JSON.stringify({ transaction: b64, requestId: "req_dca_cancel" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/getRecurringOrders")) {
        return new Response(
          JSON.stringify({
            time: [
              {
                orderKey: "DcaOrderKey11111111111111111111111111111111",
                inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                outputMint: "So11111111111111111111111111111111111111112",
                rawInDeposited: "100000000",
                rawInUsed: "25000000",
                rawOutReceived: "250000000",
                rawInAmountPerCycle: "25000000",
                cycleFrequency: 86400,
                status: "Active",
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
      rpc: { sendTransaction: async () => "fallback_sig" },
      clock,
      log: captureLog(),
      random: (n: number) => new Uint8Array(n).fill(3),
    };

    const built = await buildSpotDcaOrder(
      deps,
      store,
      {
        wallet: walletAddr,
        inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        outputMint: "So11111111111111111111111111111111111111112",
        inAmount: "100000000",
        numberOfOrders: 4,
        intervalSeconds: 86_400,
      },
      new AbortController().signal,
    );
    expect(built.ticketId.startsWith("sd_")).toBe(true);
    expect(lastCreatePayload?.["params"]).toEqual({
      time: {
        inAmount: 100_000_000,
        numberOfOrders: 4,
        interval: 86_400,
        minPrice: null,
        maxPrice: null,
        startAt: null,
      },
    });

    const msg = unsigned.slice(65);
    const sig = await WALLET.sign(msg);
    const signed = new Uint8Array(unsigned);
    signed.set(sig, 1);

    const submitted = await submitSpotDcaOrder(
      deps,
      store,
      built.ticketId,
      Buffer.from(signed).toString("base64"),
      new AbortController().signal,
    );
    expect(submitted.status).toBe("confirmed");
    expect(executedReqId).toBe("req_dca_1");

    // Replay is refused fail-closed.
    await expect(
      submitSpotDcaOrder(
        deps,
        store,
        built.ticketId,
        Buffer.from(signed).toString("base64"),
        new AbortController().signal,
      ),
    ).rejects.toThrow(/already submitted/i);

    const cancel = await buildSpotDcaCancel(
      deps,
      store,
      { wallet: walletAddr, orderKey: "DcaOrderKey11111111111111111111111111111111" },
      new AbortController().signal,
    );
    expect(cancel.kind).toBe("cancel");

    const list = await fetchSpotDcaOrders(deps, walletAddr, new AbortController().signal);
    expect(list).toHaveLength(1);
    expect(list[0]?.inAmountPerCycle).toBe("25000000");
    expect(list[0]?.cycleFrequencySec).toBe(86400);
  });

  it("refuses upstream DCA transactions containing forbidden token approvals (Rule 8)", async () => {
    const clock = fixedClock();
    const store = createLimitTicketStore(clock);
    const walletAddr = WALLET.wallet as string as Address;
    const evilWire = buildTestUnsigned(walletAddr, TOKEN_PROGRAM, Uint8Array.from([4, 1, 0, 0]));
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          transaction: Buffer.from(evilWire).toString("base64"),
          requestId: "req_evil",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    await expect(
      buildSpotDcaOrder(
        {
          fetchFn: fakeFetch,
          rpc: { sendTransaction: async () => "unused" },
          clock,
          log: captureLog(),
          random: (n: number) => new Uint8Array(n).fill(4),
        },
        store,
        {
          wallet: walletAddr,
          inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          outputMint: "So11111111111111111111111111111111111111112",
          inAmount: "100000000",
          numberOfOrders: 2,
          intervalSeconds: 3_600,
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/approvals/i);
  });
});
