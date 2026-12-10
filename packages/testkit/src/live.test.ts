import { afterEach, describe, expect, it, vi } from "vitest";
import { live, liveKey } from "./live";

describe("live gates", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("are off unless UPB_LIVE is exactly 1", () => {
    vi.stubEnv("UPB_LIVE", "true");
    vi.stubEnv("SOME_KEY", "k");
    expect(live()).toBe(false);
    expect(liveKey("SOME_KEY")).toBeNull();
  });

  it("give a key only when live and the variable holds a value", () => {
    vi.stubEnv("UPB_LIVE", "1");
    vi.stubEnv("SOME_KEY", "  k  ");
    vi.stubEnv("BLANK_KEY", "   ");
    expect(live()).toBe(true);
    expect(liveKey("SOME_KEY")).toBe("k");
    expect(liveKey("BLANK_KEY")).toBeNull();
    expect(liveKey("UNSET_KEY_FOR_THIS_TEST")).toBeNull();
  });
});
