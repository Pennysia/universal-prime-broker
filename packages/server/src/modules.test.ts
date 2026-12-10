import { describe, expect, it } from "vitest";
import type { ServiceApis } from "./apis";
import { MODULES } from "./modules";

describe("MODULES", () => {
  it("lists each service once, in start order", () => {
    const ids = MODULES.map((module) => module.id);
    expect(new Set(ids).size).toBe(ids.length);
    const all: Record<keyof ServiceApis, true> = {
      meta: true,
      quote: true,
      orders: true,
      report: true,
    };
    expect([...ids].sort()).toEqual(Object.keys(all).sort());
    expect(ids).toEqual(["meta", "quote", "orders", "report"]);
  });
});
