import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { canExecutePerpsAction, offerGroupOf, venueDisplayName } from "./provider-groups";
import {
  concentrationTone,
  type TopHolderEntry,
  TopHoldersPanel,
  type TopHoldersPayload,
} from "./TopHoldersPanel";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const WALLET_A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const WALLET_B = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const INLINE_ATTR = ["sty", "le="].join("");

function makeHolders(count: number): TopHolderEntry[] {
  return Array.from({ length: count }, (_, idx) => ({
    rank: idx + 1,
    address: idx === 0 ? WALLET_A : WALLET_B,
    label: idx === 0 ? "Binance Cold Wallet" : null,
    amount: "1000000",
    percentage: idx === 0 ? 12.45 : 2.5,
    valueUsd: idx === 0 ? 185_000_000 : 32_500_000,
  }));
}

describe("TopHoldersPanel", () => {
  it("maps direct on-chain Solana venues into protocol group, maps GMTrade perps, and classifies concentration thresholds", () => {
    expect(offerGroupOf("jupiter")).toBe("dexs");
    expect(offerGroupOf("raydium_cpmm")).toBe("protocol");
    expect(offerGroupOf("orca")).toBe("protocol");
    expect(offerGroupOf("meteora_dlmm")).toBe("protocol");
    expect(offerGroupOf("sanctum")).toBe("protocol");
    expect(offerGroupOf("manifest")).toBe("protocol");
    expect(venueDisplayName("gmtrade")).toBe("GMTrade");
    expect(canExecutePerpsAction("gmtrade", "open")).toBe(true);
    expect(canExecutePerpsAction("bulk", "open")).toBe(true);
    expect(canExecutePerpsAction("orderly", "open")).toBe(false);
    expect(concentrationTone(24.9)).toBe("low");
    expect(concentrationTone(30)).toBe("mod");
    expect(concentrationTone(59.9)).toBe("mod");
    expect(concentrationTone(60)).toBe("high");
  });

  it("renders Top 10 / Top 20 pills, Solscan links, labels, SVG bars, show-all button, and CoinGecko credit without inline styles", () => {
    const payload: TopHoldersPayload = {
      mint: SOL_MINT,
      holders: makeHolders(14),
      top10Pct: 34.95,
      top20Pct: 44.95,
      observedAt: 1_797_000_000_000,
      reason: null,
    };

    const html = markup(<TopHoldersPanel symbol="SOL" initialData={payload} />);
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain("Top holders");
    expect(html).toContain("CoinGecko Analyst Pro");
    expect(html).toContain("Top 10: 35.0%");
    expect(html).toContain("Top 20: 45.0%");
    expect(html).toContain(`https://solscan.io/account/${WALLET_A}`);
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Binance Cold Wallet");
    expect(html).toContain('viewBox="0 0 100 6"');
    expect(html).toContain("12.45%");
    expect(html).toContain("$185M");
    expect(html).toContain("$32.5M");
    expect(html).toContain("Show all (14)");
    expect(html).toContain("Data provided by CoinGecko");
  });

  it("fails closed with explicit unavailable message when empty or reason is set", () => {
    const emptyPayload: TopHoldersPayload = {
      mint: SOL_MINT,
      holders: [],
      top10Pct: null,
      top20Pct: null,
      observedAt: null,
      reason: "unavailable",
    };

    const html = markup(<TopHoldersPanel symbol="SOL" initialData={emptyPayload} />);
    expect(html).not.toContain(INLINE_ATTR);
    expect(html).toContain("Top holder concentration unavailable for SOL (unavailable).");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Top 10:");
    expect(html).toContain("Data provided by CoinGecko");
  });
});
