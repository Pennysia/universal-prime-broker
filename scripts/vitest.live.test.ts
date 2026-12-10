import { live } from "@upb/testkit/live";
import { describe, expect, it } from "vitest";

describe.skipIf(!live())("live project", () => {
  it("runs only when UPB_LIVE=1", () => {
    expect(live()).toBe(true);
  });
});
