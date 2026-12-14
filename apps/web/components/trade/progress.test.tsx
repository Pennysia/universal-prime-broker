import { BUILD_TICKET_EXAMPLE, ORDER_VIEW_EXAMPLE } from "@upb/core/contract/examples/order";
import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import type { Mint, Raw } from "@upb/core/model/amount";
import type { Check, OrderView } from "@upb/core/model/order";
import { describe, expect, it } from "vitest";
import { tokenLookup } from "../../lib/trade/offers";
import { canRebuild, failureLine, STEPS, stepStatus } from "../../lib/trade/order-copy";
import type { OrderEvent, OrderFailure } from "../../lib/trade/run-order";
import { decodeOrder, decodeTicket, decodeTokens } from "../../lib/trade/testing";
import { markup, structure } from "../../lib/ui/testing";
import { ChecksList } from "./ChecksList";
import { OrderProgress } from "./OrderProgress";

const TICKET = decodeTicket(BUILD_TICKET_EXAMPLE);
const ORDER = decodeOrder(ORDER_VIEW_EXAMPLE);
const LANDED: OrderView = { ...ORDER, state: "landed" };
const noop = () => {};
const TOKENS = tokenLookup(decodeTokens(TOKENS_EXAMPLE));

const render = (event: OrderEvent, now = TICKET.expiresAt - 32_000) =>
  markup(
    <OrderProgress
      event={event}
      tokens={TOKENS}
      now={now}
      onConfirm={noop}
      onRebuild={noop}
      onDismiss={noop}
    />,
  );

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
    ["review", { phase: "review", ticket: TICKET }, ["done", "active", "waiting", "waiting"]],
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
  it("during pre-sign review: shows simulated output, minimum, Pennysia 0% fee, and Confirm & Sign", () => {
    const html = render({ phase: "review", ticket: TICKET });
    expect(html).toContain("Review simulated swap");
    expect(html).toContain("Confirm within");
    expect(html).toContain("Simulated output");
    expect(html).toContain("Minimum guaranteed");
    expect(html).toContain("Pennysia fee");
    expect(html).toContain(">0%<");
    expect(html).toContain("Confirm &amp; Sign");
    expect(html).toContain(">Cancel<");
  });

  it("while signing: the checks list and the sign countdown", () => {
    const html = render({ phase: "signing", ticket: TICKET });
    expect(html).toContain("Sign within");
    expect(html).toContain(">32 s<");
    expect(html).toContain("Built by us");
    expect(html).toContain("Minimum-out guard");
    expect(html).toContain("Simulated delivery ≥ minimum");
    expect(html).toContain("At least <data class=");
    expect(html).toMatch(/value="149130600"[^>]*>149\.1306<span[^>]*>USDC<\/span>/);
    expect(html).not.toContain(">149130600<");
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

  it("links the transaction and order page once confirming", () => {
    const html = render({ phase: "confirming", ticket: TICKET, order: ORDER });
    expect(html).toContain(`href="https://solscan.io/tx/${ORDER.signature}"`);
    expect(html).toContain(`href="/order/${ORDER.orderId}"`);
    expect(html).toContain(">View order<");
  });

  it("links to the order page when failure has unknown sent status, and not when sent is no", () => {
    const unknown = render(
      failed({ step: "confirm", kind: "api", code: "unreachable" }, "unknown"),
    );
    expect(unknown).toContain(`href="/order/${TICKET.orderId}"`);
    expect(unknown).toContain(">Check order status<");

    const notSent = render(failed({ step: "sign", kind: "wallet", code: "rejected" }, "no"));
    expect(notSent).not.toContain("Check order status");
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

describe("ChecksList", () => {
  const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Mint;
  const SOL = "So11111111111111111111111111111111111111112" as Mint;
  const guard = (mint: Mint, raw: bigint): Check => ({
    id: "output_guard",
    ok: true,
    detail: "Lighthouse: output must rise by at least",
    amounts: [{ label: "At least", amount: { mint, raw: raw as Raw } }],
  });

  it("shows 49750000 raw USDC as 49.75 USDC, never the raw units", () => {
    const html = structure(<ChecksList checks={[guard(USDC, 49_750_000n)]} tokens={TOKENS} />);
    expect(html).toContain(
      'Lighthouse: output must rise by at least<span>At least <data value="49750000">49.75<span>USDC</span></data></span>',
    );
    expect(html).not.toContain(">49750000<");
  });

  it("shows SOL lamports in SOL, and an unknown token as unknown", () => {
    const sol = structure(<ChecksList checks={[guard(SOL, 1_500_000_000n)]} tokens={TOKENS} />);
    expect(sol).toContain('<data value="1500000000">1.5<span>SOL</span></data>');
    const odd = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB" as Mint;
    const none = structure(<ChecksList checks={[guard(odd, 7n)]} tokens={() => null} />);
    expect(none).toContain('<span title="Unknown token">—</span>');
  });
});
