import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { type DeepPoolRow, DeepPoolsPanel } from "./DeepPoolsPanel";

const SAMPLE_POOL: DeepPoolRow = {
  poolAddress: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  name: "SOL / USDC",
  dex: "orca",
  priceUsd: 185.2,
  change24hPct: 6.4,
  volume24hUsd: 12_000_000,
  reserveUsd: 5_000_000,
  fdvUsd: 88_000_000_000,
  buys24h: 700,
  sells24h: 300,
  baseTokenMint: "So11111111111111111111111111111111111111112",
};

describe("DeepPoolsPanel Demo fallback", () => {
  it("renders standard heading and Demo network pools fallback label cleanly with zero inline styles", () => {
    const standard = markup(<DeepPoolsPanel initialPools={[SAMPLE_POOL]} />);
    expect(standard).toContain("Top 10 by 24h volume");
    expect(standard).toContain("SOL / USDC");
    expect(standard).toContain('href="/t/SOL"');
    expect(standard).not.toMatch(/ style\s*=/);

    const demoFallback = markup(
      <DeepPoolsPanel initialPools={[SAMPLE_POOL]} initialFallback="network_pools" />,
    );
    expect(demoFallback).toContain("Top 10 Solana network pools (Demo fallback)");
    expect(demoFallback).toContain("SOL / USDC");
    expect(demoFallback).not.toMatch(/ style\s*=/);
  });
});
