import { describe, expectTypeOf, it } from "vitest";
import type { Raw } from "./amount";
import type { BuildTicket, OrderView, Receipt } from "./order";
import type { FillRow, ReportSummary, Total } from "./report";

describe("order and report types", () => {
  it("keeps every amount a bigint", () => {
    expectTypeOf<BuildTicket["lastValidBlockHeight"]>().toEqualTypeOf<bigint>();
    expectTypeOf<FillRow["stages"]["landed"]>().toEqualTypeOf<Raw>();
    expectTypeOf<FillRow["slot"]>().toEqualTypeOf<bigint>();
  });

  it("makes stages that may not apply nullable and totals over nothing null", () => {
    expectTypeOf<FillRow["stages"]["builtMin"]>().toEqualTypeOf<Raw | null>();
    expectTypeOf<ReportSummary["cost"]>().toEqualTypeOf<Total | null>();
    expectTypeOf<OrderView["receipt"]>().toEqualTypeOf<Receipt | null>();
  });

  it("only lists checks that passed", () => {
    expectTypeOf<BuildTicket["checks"][number]["ok"]>().toEqualTypeOf<true>();
  });
});
