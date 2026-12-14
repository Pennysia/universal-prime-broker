import { unixMs } from "@upb/core/model/amount";
import type { OrderState } from "@upb/core/model/order";
import { LIGHTHOUSE_PROGRAM } from "@upb/solana/constants";
import { LIGHTHOUSE_ASSERTION_FAILED } from "@upb/solana/tx/failure";
import type { Address, SignatureStatus } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { storedOrder } from "./store-suite";
import {
  applyEvent,
  type EventKind,
  type OrderEvent,
  readStatus,
  type StatusRead,
  transition,
} from "./transition";

const EVENTS: Record<EventKind, OrderEvent> = {
  claim: { kind: "claim" },
  ticket_expired: { kind: "ticket_expired" },
  refused_before_send: { kind: "refused_before_send" },
  sent: { kind: "sent" },
  send_refused: { kind: "send_refused" },
  confirmed: { kind: "confirmed" },
  escrow_created: { kind: "escrow_created" },
  escrow_auction_expired: { kind: "escrow_auction_expired" },
  escrow_filled: { kind: "escrow_filled", fillSignature: "sig-fill" },
  escrow_cancelled: { kind: "escrow_cancelled", cancelSignature: "sig-cancel" },
  chain_failed: { kind: "chain_failed", reason: "min_not_met" },
  expired_unconfirmed: { kind: "expired_unconfirmed" },
};

const STATES: OrderState[] = ["built", "submitting", "submitted", "landed", "failed", "expired"];

/** Every (state, event) pair: the next state and failure, or "-" when refused. */
const TABLE: Record<OrderState, Record<EventKind, string>> = {
  built: {
    claim: "submitting",
    ticket_expired: "expired",
    refused_before_send: "-",
    sent: "-",
    send_refused: "-",
    confirmed: "-",
    escrow_created: "-",
    escrow_auction_expired: "-",
    escrow_filled: "-",
    escrow_cancelled: "-",
    chain_failed: "-",
    expired_unconfirmed: "-",
  },
  submitting: {
    claim: "-",
    ticket_expired: "-",
    refused_before_send: "failed/refused_before_send",
    sent: "submitted",
    send_refused: "failed/send_refused",
    confirmed: "landed",
    escrow_created: "submitted",
    escrow_auction_expired: "submitted",
    escrow_filled: "landed",
    escrow_cancelled: "failed/escrow_cancelled",
    chain_failed: "failed/min_not_met",
    expired_unconfirmed: "expired",
  },
  submitted: {
    claim: "-",
    ticket_expired: "-",
    refused_before_send: "-",
    sent: "-",
    send_refused: "-",
    confirmed: "landed",
    escrow_created: "submitted",
    escrow_auction_expired: "submitted",
    escrow_filled: "landed",
    escrow_cancelled: "failed/escrow_cancelled",
    chain_failed: "failed/min_not_met",
    expired_unconfirmed: "expired",
  },
  landed: {
    claim: "-",
    ticket_expired: "-",
    refused_before_send: "-",
    sent: "-",
    send_refused: "-",
    confirmed: "-",
    escrow_created: "-",
    escrow_auction_expired: "-",
    escrow_filled: "-",
    escrow_cancelled: "-",
    chain_failed: "-",
    expired_unconfirmed: "-",
  },
  failed: {
    claim: "-",
    ticket_expired: "-",
    refused_before_send: "-",
    sent: "-",
    send_refused: "-",
    confirmed: "-",
    escrow_created: "-",
    escrow_auction_expired: "-",
    escrow_filled: "-",
    escrow_cancelled: "-",
    chain_failed: "-",
    expired_unconfirmed: "-",
  },
  expired: {
    claim: "-",
    ticket_expired: "-",
    refused_before_send: "-",
    sent: "-",
    send_refused: "-",
    confirmed: "-",
    escrow_created: "-",
    escrow_auction_expired: "-",
    escrow_filled: "-",
    escrow_cancelled: "-",
    chain_failed: "-",
    expired_unconfirmed: "-",
  },
};

const cases = STATES.flatMap((state) =>
  (Object.keys(EVENTS) as EventKind[]).map((kind) => [state, kind, TABLE[state][kind]] as const),
);

describe("transition", () => {
  it.each(cases)("%s + %s → %s", (state, kind, expected) => {
    const next = transition(state, EVENTS[kind]);
    const shown = next.ok
      ? next.failure === null
        ? next.state
        : `${next.state}/${next.failure}`
      : "-";
    expect(shown).toBe(expected);
  });

  it("carries every chain failure reason through", () => {
    for (const reason of ["min_not_met", "insufficient_funds", "chain_error"] as const) {
      expect(transition("submitted", { kind: "chain_failed", reason })).toEqual({
        ok: true,
        state: "failed",
        failure: reason,
      });
    }
  });
});

describe("applyEvent", () => {
  const t0 = unixMs(1_765_400_000_000);
  const at = unixMs(t0 + 5_000);

  it("stamps submittedAt on sent and settledAt on a final state", () => {
    const claimed = applyEvent(storedOrder("o_order-1", t0), EVENTS.claim, at);
    expect(claimed).toMatchObject({ state: "submitting", submittedAt: null, settledAt: null });
    const sent = applyEvent(claimed, EVENTS.sent, at);
    expect(sent).toMatchObject({ state: "submitted", submittedAt: at, settledAt: null });
    const later = unixMs(at + 3_000);
    const failed = applyEvent(sent, EVENTS.chain_failed, later);
    expect(failed).toMatchObject({ state: "failed", failure: "min_not_met", settledAt: later });
    expect(failed.submittedAt).toBe(at);
  });

  it("refuses what the table refuses with order_state and changes nothing", () => {
    const order = storedOrder("o_order-1", t0, "landed");
    expect(() => applyEvent(order, EVENTS.confirmed, at)).toThrow(
      expect.objectContaining({ code: "order_state" }),
    );
    expect(order.state).toBe("landed");
  });
});

describe("readStatus (the final status read)", () => {
  const LVBH = 1_000n;
  const status = (
    confirmationStatus: SignatureStatus["confirmationStatus"],
    err: SignatureStatus["err"] = null,
  ): SignatureStatus => ({
    slot: 5n,
    confirmations: null,
    failed: err !== null,
    err,
    confirmationStatus,
  });
  const programs: Address[] = [LIGHTHOUSE_PROGRAM];
  const read = (patch: Partial<StatusRead>): StatusRead => ({
    status: null,
    height: LVBH,
    lastValidBlockHeight: LVBH,
    finalRead: false,
    programAt: (i) => programs[i] ?? null,
    ...patch,
  });
  const guard = { instructionIndex: 0, custom: LIGHTHOUSE_ASSERTION_FAILED, raw: "x" };

  it.each([
    [
      "confirmed",
      read({ status: status("confirmed") }),
      { kind: "event", event: EVENTS.confirmed },
    ],
    [
      "finalized",
      read({ status: status("finalized") }),
      { kind: "event", event: EVENTS.confirmed },
    ],
    [
      "a confirmed guard failure",
      read({ status: status("confirmed", guard) }),
      { kind: "event", event: { kind: "chain_failed", reason: "min_not_met" } },
    ],
    [
      "a confirmed custom 1",
      read({ status: status("confirmed", { instructionIndex: 3, custom: 1, raw: "x" }) }),
      { kind: "event", event: { kind: "chain_failed", reason: "insufficient_funds" } },
    ],
    [
      "an unreadable confirmed error",
      read({ status: status("confirmed", { raw: "x" }) }),
      { kind: "event", event: { kind: "chain_failed", reason: "chain_error" } },
    ],
    ["processed only", read({ status: status("processed") }), { kind: "pending", resend: false }],
    [
      "a processed failure (maybe a fork)",
      read({ status: status("processed", guard), height: LVBH + 5n, finalRead: true }),
      { kind: "pending", resend: false },
    ],
    ["unseen at the last valid height", read({}), { kind: "pending", resend: true }],
    ["unseen past it, first time", read({ height: LVBH + 1n }), { kind: "final_read" }],
    [
      "unseen past it after the final read",
      read({ height: LVBH + 1n, finalRead: true }),
      { kind: "event", event: EVENTS.expired_unconfirmed },
    ],
  ] as const)("%s", (_name, input, expected) => {
    expect(readStatus(input)).toEqual(expected);
  });
});
