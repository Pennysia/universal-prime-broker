import { describe, expect, it } from "vitest";
import { isReportId, reportPath } from "./ids";

describe("report ids", () => {
  it.each([
    ["AbCdEf0123456789", true],
    ["a".repeat(64), true],
    ["short", false],
    ["a".repeat(65), false],
    ["../../etc/passwd0000", false],
    ["AbCdEf0123456789?x=1", false],
  ])("isReportId(%j) = %s", (id, ok) => {
    expect(isReportId(id)).toBe(ok);
  });

  it("builds the report page path", () => {
    expect(reportPath("AbCdEf0123456789_-")).toBe("/report/AbCdEf0123456789_-");
  });
});
