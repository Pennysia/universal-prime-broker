import { ORDER_VIEW_EXAMPLE } from "@upb/core/contract/examples/order";
import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import type { OrderView } from "@upb/core/model/order";
import { describe, expect, it } from "vitest";
import OrderPage from "../../app/order/[id]/page";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { decodeRow } from "../../lib/report/testing";
import { tokenLookup } from "../../lib/trade/offers";
import { IN_FLIGHT_MS, isOrderId, nextOrderRead, orderPath } from "../../lib/trade/order-page";
import { RECEIPT_POLL } from "../../lib/trade/order-runner";
import { decodeOrder, decodeTokens } from "../../lib/trade/testing";
import { markup } from "../../lib/ui/testing";
import { OrderSummary } from "./OrderSummary";

const ORDER = decodeOrder(ORDER_VIEW_EXAMPLE);
const ROW = decodeRow(FILL_ROW_EXAMPLE);
const TOKENS = tokenLookup(decodeTokens(TOKENS_EXAMPLE));
const landed = (row: typeof ROW | null): OrderView => ({
  ...ORDER,
  state: "landed",
  receipt: row === null ? null : { orderId: ORDER.orderId, row },
});

describe("order ids and reads", () => {
  it.each([
    ["CONSTRUCTED-EXAMPLE-order-1", true],
    ["short", false],
    ["has/slash-0123456789", false],
    ["a".repeat(65), false],
  ])("isOrderId(%s) = %s", (id, ok) => {
    expect(isOrderId(id)).toBe(ok);
  });

  it("orderPath encodes the id", () => {
    expect(orderPath("abc_DEF-0123456789")).toBe("/order/abc_DEF-0123456789");
  });

  it.each<[string, OrderView, number | null]>([
    ["submitted", ORDER, IN_FLIGHT_MS],
    ["landed, no receipt yet", landed(null), RECEIPT_POLL.missingMs],
    [
      "landed, pending",
      landed({ ...ROW, reference: null, unpricedReason: "pending" }),
      RECEIPT_POLL.pendingMs,
    ],
    ["landed, priced", landed(ROW), null],
    ["failed", { ...ORDER, state: "failed", failure: "min_not_met" }, null],
    ["expired", { ...ORDER, state: "expired" }, null],
  ])("%s → %s", (_, order, wait) => {
    expect(nextOrderRead(order)).toBe(wait);
  });
});

describe("OrderSummary", () => {
  it("shows the state, the signed terms, the checks and the transaction", () => {
    const html = markup(<OrderSummary order={ORDER} tokens={TOKENS} />);
    for (const text of [
      "Jupiter",
      "Confirming",
      "Sell",
      "Expected",
      "Minimum",
      "Built by us",
      "solscan.io/tx/",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('value="149130600"');
  });

  it("a failed order says why and that it was sent", () => {
    const html = markup(
      <OrderSummary
        order={{ ...ORDER, state: "failed", failure: "min_not_met" }}
        tokens={TOKENS}
      />,
    );
    expect(html).toContain("Failed");
    expect(html).toContain("Sent, not filled: the guard stopped a fill below the minimum.");
  });
});

describe("OrderPage", () => {
  it("renders the read-only page for a valid id", async () => {
    const page = await OrderPage({
      params: Promise.resolve({ id: "CONSTRUCTED-EXAMPLE-order-1" }),
    });
    expect(markup(<ApiProvider>{page}</ApiProvider>)).toContain("<h1>Order</h1>");
  });

  it("a malformed id is a 404, never a request", async () => {
    await expect(OrderPage({ params: Promise.resolve({ id: "../x" }) })).rejects.toThrow();
  });
});
