import { describe, expect, it } from "vitest";

const live = process.env["UPB_LIVE"] === "1";

describe.skipIf(!live)("live project", () => {
  it("runs only when UPB_LIVE=1", () => {
    expect(live).toBe(true);
  });
});
