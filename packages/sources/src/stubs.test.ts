import { describe, expect, it } from "vitest";
import { createProviderRegistry } from "./registry";

describe("scaffold stubs", () => {
  it("throw until their lane implements them", () => {
    expect(() => createProviderRegistry({ jupiter: null })).toThrow(/not_implemented/);
  });
});
