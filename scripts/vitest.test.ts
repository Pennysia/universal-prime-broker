import { describe, expect, it } from "vitest";

describe("unit project", () => {
  it("runs TypeScript tests in Node", () => {
    expect(typeof process.versions.node).toBe("string");
  });
});
