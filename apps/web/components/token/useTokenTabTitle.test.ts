import { describe, expect, it } from "vitest";
import { formatTokenTabTitle } from "./useTokenTabTitle";

describe("formatTokenTabTitle", () => {
  it("formats Backpack-style live price, arrow, Spot/Perp ticker, and brand suffix", () => {
    expect(
      formatTokenTabTitle({
        symbol: "SOL",
        name: "Solana",
        priceUsd: 57.9,
        direction: "up",
        isPerp: true,
      }),
    ).toBe("▲ 57.90 | SOL-PERP (Solana) | Pennysia");

    expect(
      formatTokenTabTitle({
        symbol: "JUP",
        name: "Jupiter",
        priceUsd: 0.1978,
        direction: "down",
        isPerp: false,
      }),
    ).toBe("▼ 0.1978 | JUP (Jupiter) | Pennysia");

    expect(
      formatTokenTabTitle({
        symbol: "SOL",
        name: "Solana",
        priceUsd: null,
        direction: null,
        isPerp: false,
      }),
    ).toBe("SOL (Solana) | Pennysia");
  });
});
