import { describe, expectTypeOf, it } from "vitest";
import type { CentiBps, Raw, UnixMs } from "./amount";
import type { FeeLine, NetOut } from "./fees";
import { INDEX_LAG_MS, MAX_AGE_MS, type Observed, type SourceId } from "./observed";
import type { Offer, ProviderId, QuoteBook } from "./offer";

describe("model types", () => {
  it("keeps brands apart from plain primitives", () => {
    expectTypeOf<bigint>().not.toExtend<Raw>();
    expectTypeOf<Raw>().toExtend<bigint>();
    expectTypeOf<number>().not.toExtend<UnixMs>();
    expectTypeOf<Raw>().not.toExtend<CentiBps>();
  });

  it("makes missing values null, never zero", () => {
    expectTypeOf<Observed<number>["observedAt"]>().toEqualTypeOf<UnixMs | null>();
    expectTypeOf<NetOut["net"]>().toEqualTypeOf<Raw | null>();
    expectTypeOf<Offer["vsMarket"]["costCentiBps"]>().toEqualTypeOf<CentiBps | null>();
    expectTypeOf<QuoteBook["reference"]["marketOut"]>().toEqualTypeOf<Raw | null>();
  });

  it("names every fee payer and every source", () => {
    expectTypeOf<FeeLine["payer"]>().toEqualTypeOf<"wallet" | "other">();
    expectTypeOf<ProviderId>().toExtend<SourceId>();
    expectTypeOf<"coingecko">().toExtend<SourceId>();
  });

  it("orders the age limits sensibly", () => {
    expectTypeOf(MAX_AGE_MS.shopGate).toEqualTypeOf<60_000>();
    const ok =
      MAX_AGE_MS.shopGate < MAX_AGE_MS.shopDisplay &&
      MAX_AGE_MS.report1s < MAX_AGE_MS.report1m &&
      MAX_AGE_MS.report1m < MAX_AGE_MS.reportTrade &&
      INDEX_LAG_MS > 0;
    if (!ok) throw new Error("age table out of order");
  });
});
