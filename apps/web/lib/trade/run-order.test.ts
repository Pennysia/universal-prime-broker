import { ClientError } from "@upb/core/contract/errors";
import { BUILD_TICKET_EXAMPLE, ORDER_VIEW_EXAMPLE } from "@upb/core/contract/examples/order";
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import { type Mint, raw, type UnixMs, unixMs, wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { BuildTicket, OrderView } from "@upb/core/model/order";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { type Signer, WalletError } from "../wallet/store";
import { ORDER_POLL, type OrderDeps, type OrderEvent, runOrder } from "./run-order";
import {
  assertData,
  chosenOfferOf,
  decodeOrder,
  decodeTicket,
  signableTicket,
  unsignedWire,
} from "./testing";

const TAKER = wallet("11111111111111111111111111111111");

const SUBMITTED = decodeOrder(ORDER_VIEW_EXAMPLE);
const LANDED: OrderView = {
  ...SUBMITTED,
  state: "landed",
  settledAt: unixMs(SUBMITTED.createdAt + 30_000),
};
const TICKET = signableTicket(decodeTicket(BUILD_TICKET_EXAMPLE), TAKER);
const OFFER = chosenOfferOf(TICKET);
const INTENT = {
  quoteId: "CONSTRUCTED-EXAMPLE-quote-1",
  offerId: TICKET.offerId,
  taker: TAKER,
  offer: OFFER,
};

type Step = OrderView | Error;

interface Script {
  build?: BuildTicket | Error;
  sign?: "ok" | WalletError | "slow";
  submit?: Step;
  polls?: Step[];
}

function setup(script: Script) {
  const clock = fixedClock(TICKET.expiresAt - 40_000);
  const calls = { build: 0, sign: 0, submit: [] as string[], polls: 0, sleeps: [] as number[] };
  const polls = [...(script.polls ?? [])];
  const signer: Signer = {
    address: TAKER,
    async signTransaction(bytes: Uint8Array, expiresAt: UnixMs) {
      calls.sign += 1;
      expect(expiresAt).toBe(TICKET.expiresAt);
      if (script.sign instanceof WalletError) throw script.sign;
      if (script.sign === "slow") clock.set(TICKET.expiresAt);
      const out = bytes.slice();
      out.fill(7, 1, 65);
      return out;
    },
  };
  const deps: OrderDeps = {
    clock,
    signer,
    sleep: async (ms) => {
      calls.sleeps.push(ms);
      clock.advance(ms);
    },
    api: {
      async build() {
        calls.build += 1;
        const answer = script.build ?? TICKET;
        if (answer instanceof Error) throw answer;
        return answer;
      },
      async submit(_id, request) {
        calls.submit.push(request.signedTransaction);
        const answer = script.submit ?? SUBMITTED;
        if (answer instanceof Error) throw answer;
        return answer;
      },
      async order() {
        calls.polls += 1;
        const answer = polls.shift() ?? LANDED;
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
  return { deps, calls, clock };
}

async function collect(deps: OrderDeps, signal = new AbortController().signal) {
  const events: OrderEvent[] = [];
  for await (const event of runOrder(deps, INTENT, signal)) events.push(event);
  return events;
}

const phases = (events: OrderEvent[]) => events.map((e) => e.phase);
const last = (events: OrderEvent[]) => events.at(-1) as OrderEvent;

describe("runOrder", () => {
  it("builds, signs, submits the signed bytes, and retries a failed poll until landed", async () => {
    const { deps, calls } = setup({
      polls: [new ClientError("unreachable", null), SUBMITTED, LANDED],
    });
    const events = await collect(deps);
    expect(phases(events)).toEqual([
      "building",
      "signing",
      "submitting",
      "confirming",
      "confirming",
      "confirming",
      "done",
    ]);
    expect(calls.polls).toBe(3);
    expect(calls.sleeps).toEqual([2_000, 2_000, 2_000]);
    const sent = decodeBase64(calls.submit[0] ?? "");
    const built = decodeBase64(TICKET.transaction);
    expect(sent?.subarray(65)).toEqual(built?.subarray(65));
    expect(sent?.subarray(1, 65).every((b) => b === 7)).toBe(true);
    expect(last(events)).toMatchObject({ phase: "done", order: { state: "landed" } });
  });

  it("a user rejection ends the flow with nothing sent", async () => {
    const { deps, calls } = setup({ sign: new WalletError("rejected") });
    const events = await collect(deps);
    expect(phases(events)).toEqual(["building", "signing", "failed"]);
    expect(last(events)).toMatchObject({ failure: { step: "sign", code: "rejected" }, sent: "no" });
    expect(calls.submit).toEqual([]);
  });

  it("never submits a ticket that expired while the wallet was open", async () => {
    const { deps, calls } = setup({ sign: "slow" });
    const events = await collect(deps);
    expect(last(events)).toMatchObject({ failure: { step: "sign", code: "expired" }, sent: "no" });
    expect(calls.submit).toEqual([]);
  });

  it("a build error is reported at the build step, nothing sent", async () => {
    const { deps, calls } = setup({ build: new ApiError("offer_unavailable", "x", undefined) });
    const events = await collect(deps);
    expect(phases(events)).toEqual(["building", "failed"]);
    expect(last(events)).toMatchObject({
      failure: { step: "build", code: "offer_unavailable" },
      sent: "no",
    });
    expect(calls.sign).toBe(0);
  });

  describe("refuses a ticket that is not the clicked offer's order, before the wallet sees it", () => {
    const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB" as Mint;
    const OTHER = "So11111111111111111111111111111111111111112";
    const { terms } = TICKET;
    const wire = (parts: Parameters<typeof unsignedWire>[0]) => encodeBase64(unsignedWire(parts));
    const guards = [assertData(terms.minOut.raw), assertData(-terms.sell.raw)];
    const cases: [string, BuildTicket][] = [
      ["another offer", { ...TICKET, offerId: "raptor:other" }],
      ["another provider", { ...TICKET, provider: "raptor" }],
      [
        "a larger amount",
        { ...TICKET, terms: { ...terms, sell: { ...terms.sell, raw: raw(terms.sell.raw + 1n) } } },
      ],
      [
        "another sold mint",
        { ...TICKET, terms: { ...terms, sell: { ...terms.sell, mint: USDT } } },
      ],
      [
        "a lower minimum",
        {
          ...TICKET,
          terms: { ...terms, minOut: { ...terms.minOut, raw: raw(terms.minOut.raw - 1n) } },
        },
      ],
      [
        "another output mint",
        { ...TICKET, terms: { ...terms, minOut: { ...terms.minOut, mint: USDT } } },
      ],
      [
        "an expected amount in another mint",
        { ...TICKET, terms: { ...terms, expectedOut: { ...terms.expectedOut, mint: USDT } } },
      ],
      [
        "bytes that are not a message",
        { ...TICKET, transaction: decodeTicket(BUILD_TICKET_EXAMPLE).transaction },
      ],
      [
        "another fee payer",
        { ...TICKET, transaction: wire({ feePayer: OTHER, lighthouse: guards }) },
      ],
      [
        "two signers",
        { ...TICKET, transaction: wire({ feePayer: TAKER, signers: 2, lighthouse: guards }) },
      ],
      [
        "a lower guarded minimum",
        {
          ...TICKET,
          transaction: wire({
            feePayer: TAKER,
            lighthouse: [assertData(terms.minOut.raw - 1n), guards[1] ?? []],
          }),
        },
      ],
      [
        "a larger guarded input",
        {
          ...TICKET,
          transaction: wire({
            feePayer: TAKER,
            lighthouse: [guards[0] ?? [], assertData(-terms.sell.raw - 1n)],
          }),
        },
      ],
      [
        "no output guard",
        { ...TICKET, transaction: wire({ feePayer: TAKER, lighthouse: [guards[1] ?? []] }) },
      ],
      [
        "a third guard",
        {
          ...TICKET,
          transaction: wire({ feePayer: TAKER, lighthouse: [...guards, assertData(0n)] }),
        },
      ],
      [
        "a guard not encoded as ours",
        {
          ...TICKET,
          transaction: wire({ feePayer: TAKER, lighthouse: [...guards, [4, 0, 1, 0, 64, 6, 1]] }),
        },
      ],
    ];
    it.each(cases)("%s", async (_, ticket) => {
      const { deps, calls } = setup({ build: ticket });
      const events = await collect(deps);
      expect(phases(events)).toEqual(["building", "failed"]);
      expect(last(events)).toMatchObject({
        failure: { step: "build", kind: "api", code: "invalid_response" },
        sent: "no",
        ticket: null,
      });
      expect(calls.sign).toBe(0);
      expect(calls.submit).toEqual([]);
    });

    it("an intent whose offer is not the offer id it names", async () => {
      const { deps, calls } = setup({});
      const events: OrderEvent[] = [];
      const intent = { ...INTENT, offer: { ...OFFER, id: "raptor:other" } };
      for await (const e of runOrder(deps, intent, new AbortController().signal)) events.push(e);
      expect(last(events)).toMatchObject({ failure: { code: "invalid_response" }, sent: "no" });
      expect(calls.sign).toBe(0);
    });

    it("asks the build endpoint with the wire request only", async () => {
      const { deps } = setup({});
      const asked: unknown[] = [];
      const build = deps.api.build;
      deps.api.build = async (request, options) => {
        asked.push(request);
        return build(request, options);
      };
      await collect(deps);
      expect(asked).toEqual([{ quoteId: INTENT.quoteId, offerId: INTENT.offerId, taker: TAKER }]);
    });
  });

  it("a submit refused before sending ends with nothing sent", async () => {
    const { deps, calls } = setup({ submit: new ApiError("message_mismatch", "x", undefined) });
    const events = await collect(deps);
    expect(last(events)).toMatchObject({
      failure: { step: "submit", code: "message_mismatch" },
      sent: "no",
    });
    expect(calls.polls).toBe(0);
  });

  it("a submit with an unknown outcome follows the order instead of guessing", async () => {
    const { deps } = setup({ submit: new ClientError("unreachable", null), polls: [LANDED] });
    const events = await collect(deps);
    expect(phases(events)).toEqual(["building", "signing", "submitting", "confirming", "done"]);
  });

  it("an order the server shows expired and never claimed was never sent", async () => {
    const built = { ...SUBMITTED, state: "built" as const, signature: null, submittedAt: null };
    const expired = { ...built, state: "expired" as const };
    const { deps } = setup({
      submit: new ClientError("unreachable", null),
      polls: [built, expired],
    });
    expect(last(await collect(deps))).toMatchObject({
      failure: { step: "submit", code: "order_expired" },
      sent: "no",
    });
  });

  it("never judges a built order by the browser clock: a held submit may still land", async () => {
    const built = { ...SUBMITTED, state: "built" as const, signature: null, submittedAt: null };
    const { deps, clock } = setup({
      submit: new ClientError("unreachable", null),
      polls: [built, built, LANDED],
    });
    // The browser clock runs ahead: it already thinks the ticket expired.
    const ahead = { ...deps, sleep: async () => clock.set(unixMs(TICKET.expiresAt + 5_000)) };
    const events = await collect(ahead);
    expect(events.some((e) => e.phase === "failed")).toBe(false);
    expect(last(events)).toMatchObject({ phase: "done", order: { state: "landed" } });
  });

  it.each<[string, OrderView, string, string]>([
    [
      "min not met",
      { ...SUBMITTED, state: "failed", failure: "min_not_met" },
      "min_not_met",
      "yes",
    ],
    [
      "refused before send",
      { ...SUBMITTED, state: "failed", failure: "refused_before_send" },
      "refused_before_send",
      "no",
    ],
    ["expired", { ...SUBMITTED, state: "expired" }, "expired", "yes"],
  ])("a settled order that did not land: %s", async (_, view, reason, sent) => {
    const { deps } = setup({ polls: [view] });
    expect(last(await collect(deps))).toMatchObject({
      phase: "failed",
      failure: { step: "confirm", reason },
      sent,
    });
  });

  it("stops following after too many failed reads in a row, saying it may have been sent", async () => {
    const { deps, calls } = setup({
      polls: Array(ORDER_POLL.maxFailures).fill(new ClientError("unreachable", null)),
    });
    expect(last(await collect(deps))).toMatchObject({
      failure: { step: "confirm", code: "unreachable" },
      sent: "unknown",
    });
    expect(calls.polls).toBe(ORDER_POLL.maxFailures);
    expect(calls.sleeps.slice(0, 4)).toEqual([2_000, 2_000, 4_000, 8_000]);
  });

  it("stops quietly when aborted", async () => {
    const controller = new AbortController();
    const { deps } = setup({});
    const events: OrderEvent[] = [];
    for await (const event of runOrder(deps, INTENT, controller.signal)) {
      events.push(event);
      if (event.phase === "submitting") controller.abort();
    }
    expect(phases(events)).toEqual(["building", "signing", "submitting"]);
  });

  it("refuses a signer for another wallet", async () => {
    const { deps } = setup({});
    const other = {
      ...deps,
      signer: { ...deps.signer, address: wallet("So11111111111111111111111111111111111111112") },
    };
    expect(phases(await collect(other))).toEqual(["failed"]);
  });

  it("accepts an async escrow ticket with 1 input guard and refuses mismatched guards", async () => {
    const escrowSettlement = {
      kind: "escrow" as const,
      escrowAccount: "EscrowPda1111111111111111111111111111111111",
      orderHash: "OrderHash1111111111111111111111111111111111",
      auctionExpiresAt: unixMs(TICKET.expiresAt + 120_000),
    };
    const validEscrow: BuildTicket = {
      ...TICKET,
      settlement: escrowSettlement,
      transaction: encodeBase64(
        unsignedWire({ feePayer: TAKER, lighthouse: [assertData(-TICKET.terms.sell.raw)] }),
      ),
    };
    const ok = setup({ build: validEscrow });
    expect(last(await collect(ok.deps)).phase).toBe("done");
    expect(ok.calls.sign).toBe(1);

    const badEscrow: BuildTicket = {
      ...validEscrow,
      transaction: encodeBase64(
        unsignedWire({
          feePayer: TAKER,
          lighthouse: [assertData(-TICKET.terms.sell.raw), assertData(TICKET.terms.minOut.raw)],
        }),
      ),
    };
    const rejected = setup({ build: badEscrow });
    expect(last(await collect(rejected.deps))).toMatchObject({
      phase: "failed",
      sent: "no",
    });
    expect(rejected.calls.sign).toBe(0);
  });
});
