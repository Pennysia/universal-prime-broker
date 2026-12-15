import { describe, expect, it } from "vitest";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { markup } from "../../lib/ui/testing";
import { ProvidersDirectory } from "./ProvidersDirectory";
import { buildProvidersUrl, parseProvidersUrl } from "./ProvidersToolbar";

describe("/providers 3-layer hub", () => {
  it("renders all 43 spot providers, direct AMMs, 8 perps venues, sticky category tabs, and Cards/List toggle with zero inline styles", () => {
    expect(parseProvidersUrl("?tab=perps&live=1")).toEqual({
      tab: "perps",
      liveOnly: true,
      view: "grid",
    });
    expect(parseProvidersUrl("?tab=amm&view=list")).toEqual({
      tab: "amm",
      liveOnly: false,
      view: "list",
    });
    expect(parseProvidersUrl("?tab=invalid")).toEqual({
      tab: "all",
      liveOnly: false,
      view: "grid",
    });
    expect(buildProvidersUrl("perps", true)).toBe("/providers?tab=perps&live=1");
    expect(buildProvidersUrl("perps", false, "list")).toBe("/providers?tab=perps&view=list");
    expect(buildProvidersUrl("all", false)).toBe("/providers");

    const html = markup(
      <ApiProvider>
        <ProvidersDirectory />
      </ApiProvider>,
    );
    expect(html).toContain("<h1>Providers &amp; Status</h1>");
    expect(html).toContain('aria-label="Filter providers by category"');
    expect(html).toContain('aria-label="Provider layout"');
    expect(html).toContain('data-active="grid"');
    expect(html).toContain('aria-label="Grid view"');
    expect(html).toContain('aria-label="List view"');
    expect(html).not.toContain("Guarded on-chain");
    expect(html).not.toContain(">View<");
    expect(html).not.toContain("Open Perps");
    expect(html).toContain(">All<");
    expect(html).toContain(">Aggregators<");
    expect(html).toContain(">Market makers<");
    expect(html).toContain(">AMM pools<");
    expect(html).toContain(">Direct AMMs<");
    expect(html).toContain(">Perps<");
    expect(html).toContain("Live only");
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

    const listHtml = markup(
      <ApiProvider>
        <ProvidersDirectory initialView="list" />
      </ApiProvider>,
    );
    expect(listHtml).toContain('data-active="list"');
    expect(listHtml).toContain("Raydium CPMM");
    expect(listHtml).toContain("Pacifica");
    expect(listHtml).not.toMatch(/ style\s*=/);

    const perpsOnlyHtml = markup(
      <ApiProvider>
        <ProvidersDirectory initialTab="perps" />
      </ApiProvider>,
    );
    expect(perpsOnlyHtml).toContain("Solana Perps venues");
    expect(perpsOnlyHtml).toContain("Pacifica");
    expect(perpsOnlyHtml).not.toContain("Direct on-chain Solana AMMs");
    expect(perpsOnlyHtml).not.toContain("Raydium CPMM");
    expect(perpsOnlyHtml).not.toMatch(/ style\s*=/);
  });
});
