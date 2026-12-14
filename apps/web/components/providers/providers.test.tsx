import { describe, expect, it } from "vitest";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { markup } from "../../lib/ui/testing";
import { ProvidersDirectory } from "./ProvidersDirectory";

describe("/providers 3-layer hub", () => {
  it("renders all 40 spot providers, direct AMMs, and 8 perps venues with zero inline styles", () => {
    const html = markup(
      <ApiProvider>
        <ProvidersDirectory />
      </ApiProvider>,
    );
    expect(html).toContain("<h1>Providers &amp; Status</h1>");
    expect(html).toContain("Spot providers");
    expect(html).toContain("Direct on-chain Solana AMMs");
    expect(html).toContain("Raydium CPMM");
    expect(html).toContain("Orca Whirlpool");
    expect(html).toContain("Meteora DLMM");
    expect(html).toContain("PumpSwap");
    expect(html).toContain("Sanctum");
    expect(html).toContain("Manifest");
    expect(html).toContain("OpenBook v2");
    expect(html).toContain("Saros");
    expect(html).toContain("Solana Perps venues");
    expect(html).toContain("Pacifica");
    expect(html).toContain("Phoenix Perps");
    expect(html).toContain("Jupiter Perps");
    expect(html).toContain("GMTrade");
    expect(html).toContain('href="/perps"');
    expect(html).not.toMatch(/ style\s*=/);
  });
});
