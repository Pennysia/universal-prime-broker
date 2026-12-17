import { ApiError } from "@upb/core/model/errors";
import type { SecretUrl } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { SENDER_MAX_MIN_TIP_LAMPORTS } from "../constants";
import type { JsonExact } from "../json";
import type { RpcCaller } from "../rpc/batch";
import { getPriorityFeeEstimate } from "../rpc/fees";
import { firstSignature } from "../rpc/send";
import { systemTransfer } from "../tx/builders";
import { compileV0, staticPolicyKeys } from "../tx/compile";
import { decodeMessage } from "../tx/policy/decode";
import { parseGrammar } from "../tx/policy/grammar";
import { checkValues } from "../tx/policy/values";
import { reasonOf } from "../tx/refuse";
import {
  AMOUNT,
  ATTACKER,
  BLOCKHASH,
  composed,
  FLOOR,
  ROUTER_RULE,
  TIP_ACCOUNT,
  WALLET,
} from "../tx/testing";
import {
  getBundleStatuses,
  isBundleUnsupportedError,
  MAX_BUNDLE_TXS,
  sendBundle,
  simulateBundle,
} from "./bundle";
import { createSender, deriveSenderMaxUrl } from "./sender";

function makeSecretUrl(raw: string): SecretUrl {
  const url = new URL(raw);
  return { origin: url.origin, reveal: () => url, toJSON: () => url.origin };
}

function makeCaller(handler: (method: string, params: readonly unknown[]) => JsonExact): RpcCaller {
  return {
    call: async (method, params = []) => handler(method, params),
    batch: async () => [],
    counters: () => ({ calls: 0, rateLimited: 0, errors: 0 }),
  };
}

describe("Helius smart execution: priority fee estimate, Sender Max & atomic bundles", () => {
  it("parses getPriorityFeeEstimate and fails gracefully to null when unsupported", async () => {
    const okCaller = makeCaller((method, params) => {
      expect(method).toBe("getPriorityFeeEstimate");
      expect(params).toEqual([{ accountKeys: [WALLET], options: { priorityLevel: "High" } }]);
      return { priorityFeeEstimate: 12_345.4 };
    });
    expect(await getPriorityFeeEstimate(okCaller, [WALLET], "High")).toBe(12_346n);

    const unsupportedCaller = makeCaller(() => {
      throw new ApiError("upstream_unavailable", "Method not found", {
        reason: "rpc_error",
        code: -32601,
      });
    });
    expect(await getPriorityFeeEstimate(unsupportedCaller, [WALLET])).toBeNull();
  });

  it("derives Helius Sender Max URL by stripping swqos_only=true and routes sendMax there", async () => {
    const base = makeSecretUrl("https://sender.helius-rpc.com/fast?swqos_only=true");
    const derived = deriveSenderMaxUrl(base);
    expect(derived?.reveal().toString()).toBe("https://sender.helius-rpc.com/fast");
    expect(deriveSenderMaxUrl(makeSecretUrl("https://sender.helius-rpc.com/fast"))).toBeNull();

    const wire = new Uint8Array(70);
    wire[0] = 1;
    wire[1] = 9;
    const expectedSig = firstSignature(wire);
    const hitUrls: string[] = [];
    const clock = fixedClock();
    const sender = createSender({
      url: base,
      fetch: async (input) => {
        hitUrls.push(String(input));
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: expectedSig }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      clock,
      timers: fakeTimers(clock),
      log: captureLog(),
      limits: { windowMs: 1_000, overall: 10, perMethod: 10, backOffMs: 1_000, maxWaitMs: 0 },
    });
    await sender.send(wire);
    await sender.sendMax?.(wire);
    expect(hitUrls).toEqual([
      "https://sender.helius-rpc.com/fast?swqos_only=true",
      "https://sender.helius-rpc.com/fast",
    ]);
  });

  it("supports simulateBundle, sendBundle, getBundleStatuses and rejects invalid sizes", async () => {
    const wireA = new Uint8Array(70);
    wireA[0] = 1;
    wireA[1] = 11;
    const wireB = new Uint8Array(70);
    wireB[0] = 1;
    wireB[1] = 22;
    const caller = makeCaller((method) => {
      if (method === "simulateBundle") return { value: { summary: "succeeded" } };
      if (method === "sendBundle") return "bundle_abc123";
      if (method === "getBundleStatuses") {
        return {
          value: [
            {
              bundle_id: "bundle_abc123",
              transactions: ["sigA", "sigB"],
              slot: 320_000_000,
              confirmation_status: "confirmed",
              err: { Ok: null },
            },
          ],
        };
      }
      throw new Error(`unexpected ${method}`);
    });

    const sim = await simulateBundle(caller, [wireA, wireB]);
    expect(sim.ok).toBe(true);
    expect(await sendBundle(caller, [wireA, wireB])).toBe("bundle_abc123");
    const [status] = await getBundleStatuses(caller, ["bundle_abc123"]);
    expect(status?.confirmationStatus).toBe("confirmed");
    expect(status?.failed).toBe(false);

    await expect(sendBundle(caller, [])).rejects.toThrow(RangeError);
    await expect(
      sendBundle(
        caller,
        Array.from({ length: MAX_BUNDLE_TXS + 1 }, () => wireA),
      ),
    ).rejects.toThrow(RangeError);

    expect(
      isBundleUnsupportedError(
        new ApiError("upstream_unavailable", "Method not found", {
          reason: "rpc_error",
          code: -32601,
        }),
      ),
    ).toBe(true);
    expect(
      isBundleUnsupportedError(
        new ApiError("upstream_unavailable", "Bundle failed", {
          reason: "rpc_error",
          code: -32002,
        }),
      ),
    ).toBe(false);
  });

  it("enforces exact 0.001 SOL static tip account policy for mev_protect mode", async () => {
    const checkWithTip = async (recipient: typeof TIP_ACCOUNT, lamports: bigint) => {
      const c = await composed("token_token");
      const list = [...c.instructions.slice(0, -1), systemTransfer(WALLET, recipient, lamports)];
      const swap = list.find((ix) => ix.programAddress === c.input.parts.swap.programAddress);
      const keep = staticPolicyKeys(list, swap ?? c.input.parts.swap);
      const compiled = compileV0({
        payer: WALLET,
        instructions: list,
        blockhash: BLOCKHASH,
        tables: [],
        keepStatic: keep,
      });
      const decoded = decodeMessage(compiled.message, [], [ROUTER_RULE]);
      return checkValues(decoded, parseGrammar(decoded.instructions), {
        accounts: c.accounts,
        amount: AMOUNT,
        floor: FLOOR,
        tip: "mev_protect",
      });
    };

    const ok = await checkWithTip(TIP_ACCOUNT, SENDER_MAX_MIN_TIP_LAMPORTS);
    expect(ok.tip).toEqual({ account: TIP_ACCOUNT, lamports: SENDER_MAX_MIN_TIP_LAMPORTS });

    await expect(checkWithTip(TIP_ACCOUNT, 5_000n)).rejects.toSatisfy(
      (err: unknown) => reasonOf(err) === "tip_amount",
    );
    await expect(checkWithTip(TIP_ACCOUNT, 2_000_000n)).rejects.toSatisfy(
      (err: unknown) => reasonOf(err) === "tip_amount",
    );
    await expect(checkWithTip(ATTACKER, SENDER_MAX_MIN_TIP_LAMPORTS)).rejects.toSatisfy(
      (err: unknown) => reasonOf(err) === "tip_account",
    );
  });
});
