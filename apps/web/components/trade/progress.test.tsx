import { BUILD_TICKET_EXAMPLE, ORDER_VIEW_EXAMPLE } from "@upb/core/contract/examples/order";
import type { OrderView } from "@upb/core/model/order";
import { describe, expect, it } from "vitest";
import { canRebuild, failureLine, STEPS, stepStatus } from "../../lib/trade/order-copy";
import type { OrderEvent, OrderFailure } from "../../lib/trade/run-order";
import { decodeOrder, decodeTicket } from "../../lib/trade/testing";
import { markup } from "../../lib/ui/testing";
import { OrderProgress } from "./OrderProgress";

const TICKET = decodeTicket(BUILD_TICKET_EXAMPLE);
const ORDER = decodeOrder(ORDER_VIEW_EXAMPLE);
const LANDED: OrderView = { ...ORDER, state: "landed" };
const noop = () => {};

const render = (event: OrderEvent, now = TICKET.expiresAt - 32_000) =>
  markup(<OrderProgress event={event} now={now} onRebuild={noop} onDismiss={noop} />);

const statuses = (event: OrderEvent) => STEPS.map((step) => stepStatus(event, step.id));

const failed = (failure: OrderFailure, sent: "no" | "unknown" | "yes" = "no"): OrderEvent => ({
  phase: "failed",
  failure,
  sent,
  ticket: TICKET,
  order: null,
});

describe("stepStatus", () => {
  it.each<[string, OrderEvent, string[]]>([
    ["building", { phase: "building" }, ["active", "waiting", "waiting", "waiting"]],
    ["signing", { phase: "signing", ticket: TICKET }, ["done", "active", "waiting", "waiting"]],
    [
      "confirming",
      { phase: "confirming", ticket: TICKET, order: ORDER },
      ["done", "done", "done", "active"],
    ],
    ["done", { phase: "done", ticket: TICKET, order: LANDED }, ["done", "done", "done", "done"]],
    [
      "declined",
      failed({ step: "sign", kind: "wallet", code: "rejected" }),
      ["done", "failed", "waiting", "waiting"],
    ],
  ])("%s", (_, event, expected) => {
    expect(statuses(event)).toEqual(expected);
  });
});

describe("OrderProgress", () => {
  it("while signing: the checks list and the sign countdown", () => {
    const html = render({ phase: "signing", ticket: TICKET });
    expect(html).toContain("Sign within");
    expect(html).toContain(">32 s<");
    expect(html).toContain("Built by us");
    expect(html).toContain("Minimum-out guard");
    expect(html).toContain("Simulated delivery ≥ minimum");
    expect(html).toContain("minimum 149.1306 USDC");
    expect(html).not.toContain("Rebuild");
  });

  it("an expired ticket offers one-click rebuild and says nothing was sent", () => {
    const html = render(
      failed({ step: "sign", kind: "wallet", code: "expired" }),
      TICKET.expiresAt,
    );
    expect(html).toContain("Not sent: order expired before signing.");
    expect(html).toContain(">Rebuild<");
    expect(html).not.toContain("Sign within");
  });

  it("a decline offers no rebuild", () => {
    const html = render(failed({ step: "sign", kind: "wallet", code: "rejected" }));
    expect(html).toContain("Not sent: declined in the wallet.");
    expect(html).not.toContain("Rebuild");
  });

  it("links the transaction once there is a signature", () => {
    const html = render({ phase: "confirming", ticket: TICKET, order: ORDER });
    expect(html).toContain(`href="https://solscan.io/tx/${ORDER.signature}"`);
  });
});

describe("failureLine and canRebuild", () => {
  it.each<[OrderFailure, string, boolean]>([
    [
      { step: "build", kind: "api", code: "offer_unavailable" },
      "Not sent: offer no longer available.",
      true,
    ],
    [
      { step: "build", kind: "api", code: "simulation_failed" },
      "Not sent: simulation refused the route.",
      false,
    ],
    [
      { step: "sign", kind: "wallet", code: "timeout" },
      "Not sent: the wallet did not answer in time.",
      true,
    ],
    [
      { step: "sign", kind: "wallet", code: "changed" },
      "Not sent: the wallet changed the transaction.",
      false,
    ],
    [{ step: "submit", kind: "api", code: "order_expired" }, "Not sent: order expired.", true],
    [
      { step: "confirm", kind: "api", code: "unreachable" },
      "Unknown if landed: server unreachable.",
      false,
    ],
    [
      { step: "confirm", kind: "order", reason: "min_not_met" },
      "Sent, not filled: the guard stopped a fill below the minimum.",
      false,
    ],
    [
      { step: "confirm", kind: "order", reason: "expired" },
      "Not landed before the blockhash expired.",
      true,
    ],
  ])("%j", (failure, line, rebuild) => {
    expect(failureLine(failure)).toBe(line);
    expect(canRebuild(failure)).toBe(rebuild);
  });
});
