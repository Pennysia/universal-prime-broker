import { encodeBase64 } from "@upb/core/contract/transaction";
import { ApiError } from "@upb/core/model/errors";
import type { FetchFn } from "@upb/core/model/runtime";
import { createRpc } from "@upb/solana/rpc/client";
import { firstSignature } from "@upb/solana/rpc/send";
import { testUrl } from "@upb/solana/rpc/test-helpers";
import type { Broadcast } from "@upb/solana/send/broadcast";
import { createSender } from "@upb/solana/send/sender";
import { signedTransaction } from "@upb/solana/tx/serialize";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { builtOrder } from "../testing-order";
import { NODE_UNHEALTHY_CODE, SEND_TX_FAILURE_CODE, sendOutcome, sendOwn } from "./send";
import { verifyAndClaim } from "./verify";

const KEYS = testKeypair();

async function claimedOrder() {
  const clock = fixedClock();
  const built = await builtOrder(KEYS, clock);
  const claim = await verifyAndClaim({ store: built.store, clock }, built.order.id, built.signed);
  if (claim.kind !== "claimed") throw new Error("expected a claim");
  return { clock, built, order: claim.order };
}

/** A real RPC client and a real Sender over two fake JSON-RPC endpoints. */
function sinks(clock: ReturnType<typeof fixedClock>, answer: (params: unknown[]) => unknown) {
  const rpcNode = fakeRpc({ sendTransaction: answer });
  const senderNode = fakeRpc({ sendTransaction: answer });
  const fetch: FetchFn = (input, init) => {
    const url = new Request(input, init).url;
    return url.startsWith("https://sender.test/")
      ? senderNode.fetch(input, init)
      : rpcNode.fetch(input, init);
  };
  const deps = { fetch, clock, timers: fakeTimers(clock), log: captureLog() };
  const rpc = createRpc({ ...deps, url: testUrl("https://rpc.test/") });
  const sender = createSender({
    ...deps,
    url: testUrl("https://sender.test/fast?swqos_only=true"),
  });
  return { rpc, sender, rpcNode, senderNode };
}

describe("sendOwn", () => {
  it("sends both sinks identical canonical bytes: our serialization of the order", async () => {
    const { clock, built, order } = await claimedOrder();
    const signature = firstSignature(built.signed);
    const { rpc, sender, rpcNode, senderNode } = sinks(clock, () => signature);
    const { outcome } = await sendOwn({ rpc, sender }, order);
    expect(outcome).toBe("sent");
    const canonical = encodeBase64(signedTransaction(built.signature, built.order.message));
    const [viaRpc] = rpcNode.calls;
    const [viaSender] = senderNode.calls;
    expect(viaRpc?.params).toEqual([
      canonical,
      { encoding: "base64", skipPreflight: true, maxRetries: 0 },
    ]);
    expect(viaSender?.params).toEqual(viaRpc?.params);
  });

  it("sends through the RPC alone when Sender is off", async () => {
    const { clock, built, order } = await claimedOrder();
    const { rpc, rpcNode, senderNode } = sinks(clock, () => firstSignature(built.signed));
    expect((await sendOwn({ rpc, sender: null }, order)).outcome).toBe("sent");
    expect(rpcNode.calls).toHaveLength(1);
    expect(senderNode.calls).toHaveLength(0);
  });

  it("is refused only when every node refused the bytes", async () => {
    const { clock, order } = await claimedOrder();
    const { rpc, sender } = sinks(clock, () => {
      throw { code: -32003, message: "Transaction signature verification failure" };
    });
    expect((await sendOwn({ rpc, sender }, order)).outcome).toBe("refused");
  });

  it("treats real RPC and Sender -32002 AlreadyProcessed and -32005 NodeUnhealthy as sent", async () => {
    const first = await claimedOrder();
    const already = sinks(first.clock, () => {
      throw { code: SEND_TX_FAILURE_CODE, message: "This transaction has already been processed" };
    });
    expect((await sendOwn({ rpc: already.rpc, sender: already.sender }, first.order)).outcome).toBe(
      "sent",
    );

    const second = await claimedOrder();
    const unhealthy = sinks(second.clock, () => {
      throw { code: NODE_UNHEALTHY_CODE, message: "Node is behind by 42 slots" };
    });
    expect(
      (await sendOwn({ rpc: unhealthy.rpc, sender: unhealthy.sender }, second.order)).outcome,
    ).toBe("sent");
  });

  it("refuses to send an order that was never claimed", async () => {
    const clock = fixedClock();
    const { order } = await builtOrder(KEYS, clock);
    const { rpc } = sinks(clock, () => "x");
    await expect(sendOwn({ rpc, sender: null }, order)).rejects.toThrow(RangeError);
  });
});

describe("sendOutcome (ambiguous is not failed)", () => {
  const nodeError = new ApiError("upstream_unavailable", "x", {
    reason: "rpc_error",
    code: -32003,
  });
  const strippedAlready = new ApiError("upstream_unavailable", "Solana RPC is unavailable", {
    method: "sendTransaction",
    reason: "rpc_error",
    code: SEND_TX_FAILURE_CODE,
  });
  const boolAlready = new ApiError("upstream_unavailable", "Solana RPC is unavailable", {
    method: "sendTransaction",
    reason: "rpc_error",
    code: -32003,
    alreadyProcessed: true,
  });
  const confirmedNotAlready = new ApiError("upstream_unavailable", "Solana RPC is unavailable", {
    method: "sendTransaction",
    reason: "rpc_error",
    code: SEND_TX_FAILURE_CODE,
    alreadyProcessed: false,
  });
  const timeout = new ApiError("upstream_unavailable", "x", { reason: "timeout" });
  const paced = new ApiError("budget_exhausted", "x", { reason: "paced" });
  const result = (rpc: Broadcast["rpc"], sender: Broadcast["sender"]): Broadcast => ({
    signature: "s",
    accepted: rpc.ok || sender?.ok === true,
    rpc,
    sender,
  });

  it.each([
    ["both accepted", result({ ok: true }, { ok: true }), "sent"],
    ["one accepted", result({ ok: false, error: nodeError }, { ok: true }), "sent"],
    [
      "both refused by a node",
      result({ ok: false, error: nodeError }, { ok: false, error: nodeError }),
      "refused",
    ],
    ["the RPC refused, Sender off", result({ ok: false, error: nodeError }, null), "refused"],
    [
      "both returned stripped -32002",
      result({ ok: false, error: strippedAlready }, { ok: false, error: strippedAlready }),
      "sent",
    ],
    [
      "boolean detail.alreadyProcessed: true",
      result({ ok: false, error: boolAlready }, { ok: false, error: boolAlready }),
      "sent",
    ],
    [
      "-32002 explicitly marked alreadyProcessed: false",
      result({ ok: false, error: confirmedNotAlready }, { ok: false, error: confirmedNotAlready }),
      "refused",
    ],
    [
      "a refusal and a timeout",
      result({ ok: false, error: nodeError }, { ok: false, error: timeout }),
      "sent",
    ],
    [
      "a refusal and a pacing skip",
      result({ ok: false, error: nodeError }, { ok: false, error: paced }),
      "sent",
    ],
    ["the RPC timed out, Sender off", result({ ok: false, error: timeout }, null), "sent"],
  ] as const)("%s → %s", (_name, input, expected) => {
    expect(sendOutcome(input)).toBe(expected);
  });
});
