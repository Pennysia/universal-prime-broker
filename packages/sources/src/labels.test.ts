import { address } from "@solana/kit";
import { PROGRAM_LABELS } from "@upb/solana/read/labels";
import { describe, expect, it } from "vitest";
import { JUPITER_LABEL_PROGRAMS, venueLabel } from "./labels";

const POOL = address("8FnX3xo2yYw3EUE6w3nQA4GfXGS9wpK6oj3veJpbFzLo");
const WHIRLPOOL = address("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
const GOONFI = address("goonuddtQRrWqqn5nFyczVKaie28f3kDkHWkHtURSLE");

describe("venueLabel", () => {
  it.each([
    ["Jupiter's Whirlpool label", { program: null, label: "Whirlpool" }, "Orca Whirlpools"],
    ["Jupiter's Raydium CP label", { program: null, label: "Raydium CP" }, "Raydium CPMM"],
    ["Jupiter's Pump.fun Amm label", { program: null, label: "Pump.fun Amm" }, "PumpSwap"],
    ["Raptor's program id over its text", { program: WHIRLPOOL, label: "Orca" }, "Orca Whirlpools"],
    ["an unknown program's plain text", { program: GOONFI, label: " GoonFi V2 " }, "GoonFi V2"],
    ["an unknown Jupiter label", { program: null, label: "BisonFi" }, "BisonFi"],
    ["markup", { program: null, label: "<b>x</b>" }, "8FnX…FzLo"],
    ["an empty label", { program: null, label: "" }, "8FnX…FzLo"],
    ["a number", { program: null, label: 7 }, "8FnX…FzLo"],
    ["a long label", { program: null, label: "x".repeat(41) }, "8FnX…FzLo"],
  ])("names %s", (_, hop, expected) => {
    expect(venueLabel({ ...hop, pool: POOL })).toBe(expected);
  });

  it("never names a router as a venue", () => {
    const jupiter = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
    expect(venueLabel({ program: jupiter, label: "Jupiter", pool: POOL })).toBe("Jupiter");
    expect(venueLabel({ program: jupiter, label: "", pool: POOL })).toBe("8FnX…FzLo");
  });

  it("maps every Jupiter label to a program we name", () => {
    for (const [label, program] of JUPITER_LABEL_PROGRAMS) {
      expect(PROGRAM_LABELS.get(program)?.kind, label).toBe("venue");
    }
  });
});
