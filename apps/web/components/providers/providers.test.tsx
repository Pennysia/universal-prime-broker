import { existsSync } from "node:fs";
import { join } from "node:path";
import { PROVIDER_ORDER } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { markup } from "../../lib/ui/testing";
import { PERPS_LOGO_FILE, PROVIDER_LOGO_FILE } from "../ui/ProviderLogo";
import { PERPS_VENUE_META } from "./ExecutionLayers";
import { ProviderCard, ProviderListRow } from "./ProviderCard";
import { ProvidersDirectory } from "./ProvidersDirectory";
import { buildProvidersUrl, parseProvidersUrl } from "./ProvidersToolbar";

describe("/providers 3-layer hub", () => {
  it("renders all 43 spot providers, direct AMMs, 8 perps venues, sticky category tabs, and Cards/List toggle with zero inline styles", () => {
    expect(parseProvidersUrl("?tab=perps&live=1")).toEqual({
      section: "venues",
      tab: "perps",
      liveOnly: true,
      view: "grid",
    });
    expect(parseProvidersUrl("?tab=amm&view=list")).toEqual({
      section: "venues",
      tab: "amm",
      liveOnly: false,
      view: "list",
    });
    expect(parseProvidersUrl("?section=track-record")).toEqual({
      section: "track-record",
      tab: "track-record",
      liveOnly: false,
      view: "grid",
    });
    expect(parseProvidersUrl("?tab=invalid")).toEqual({
      section: "venues",
      tab: "all",
      liveOnly: false,
      view: "grid",
    });
    expect(buildProvidersUrl("perps", true)).toBe("/explore?tab=providers&venue=perps&live=1");
    expect(buildProvidersUrl("perps", false, "list")).toBe(
      "/explore?tab=providers&venue=perps&view=list",
    );
    expect(buildProvidersUrl("all", false, "grid", "track-record")).toBe(
      "/explore?tab=providers&section=track-record",
    );
    expect(buildProvidersUrl("all", false)).toBe("/explore?tab=providers");

    const html = markup(
      <ApiProvider>
        <ProvidersDirectory />
      </ApiProvider>,
    );
    expect(html).not.toContain(">All venues<");
    expect(html).toContain(">Track record<");
    expect(html).toContain("tabCatDivider");
    expect(html.indexOf(">Perps<")).toBeLessThan(html.indexOf("tabCatDivider"));
    expect(html.indexOf("tabCatDivider")).toBeLessThan(html.indexOf(">Track record<"));
    expect(html).toContain('aria-label="Filter providers by category"');
    expect(html).toContain('aria-label="Live system status"');
    expect(html.indexOf('aria-label="Filter providers by category"')).toBeLessThan(
      html.indexOf('aria-label="Live system status"'),
    );
    expect(html).toContain(">System status<");
    expect(html).toContain(">Venues<");
    expect(html).toContain(`>${PROVIDER_PROFILES.length + PERPS_VENUE_META.length}<`);
    expect(html.indexOf(">Venues<")).toBeLessThan(html.indexOf(">Spot<"));
    expect(html).not.toContain("63 venues");
    expect(html).not.toContain(">65<");
    expect(html).not.toContain("Delivery track record");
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
    expect(html).not.toContain(">Direct AMMs<");
    expect(html).toContain(">Perps<");
    expect(html).toContain("Live only");
    expect(html).toContain(">Spot<");
    expect(html).not.toContain("Direct on-chain Solana AMMs");
    expect(html).toContain("Raydium CPMM");
    expect(html).toContain("Orca Whirlpool");
    expect(html).toContain("Meteora DLMM");
    expect(html).toContain("PumpSwap");
    expect(html).toContain("Sanctum");
    expect(html).toContain("Manifest");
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
    expect(listHtml).toContain(">#<");
    expect(listHtml).toContain(">Provider<");
    expect(listHtml).toContain(">Venue<");
    expect(listHtml).toContain(">Overview<");
    expect(listHtml).toContain(">Status<");
    expect(listHtml).toContain('data-search-slot=""');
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
    expect(perpsOnlyHtml).not.toContain("Raydium CPMM");
    expect(perpsOnlyHtml).not.toMatch(/ style\s*=/);

    const trackHtml = markup(
      <ApiProvider>
        <ProvidersDirectory initialSection="track-record" />
      </ApiProvider>,
    );
    expect(trackHtml).toContain("Delivery track record");
    expect(trackHtml).toContain('aria-label="Filter providers by category"');
    expect(trackHtml).toContain('aria-label="Live system status"');
    expect(trackHtml).not.toContain('aria-label="Provider layout"');
    expect(trackHtml).not.toMatch(/ style\s*=/);
  });

  it("displays Live (not Quoting) for enabled spot providers and Offline for disabled ones", () => {
    const jupiter = PROVIDER_PROFILES.find((p) => p.id === "jupiter");
    expect(jupiter).toBeDefined();
    if (jupiter === undefined) return;
    const liveCard = markup(
      <ProviderCard profile={jupiter} view={{ id: "jupiter", enabled: true, needsKey: false }} />,
    );
    const liveRow = markup(
      <ProviderListRow
        profile={jupiter}
        view={{ id: "jupiter", enabled: true, needsKey: false }}
        rank={1}
      />,
    );
    const offlineCard = markup(
      <ProviderCard profile={jupiter} view={{ id: "jupiter", enabled: false, needsKey: false }} />,
    );
    expect(liveCard).toContain(">Live<");
    expect(liveCard).not.toContain(">Quoting<");
    expect(liveRow).toContain(">1<");
    expect(liveRow).toContain(">Live<");
    expect(liveRow).not.toContain(">Quoting<");
    expect(offlineCard).toContain(">Offline<");
  });

  it("displays live Verified Fill Reliability from /api/v1/delivery and fails closed on 0 fills", () => {
    const jupiter = PROVIDER_PROFILES.find((p) => p.id === "jupiter");
    const raydium = PROVIDER_PROFILES.find((p) => p.id === "raydium");
    expect(jupiter).toBeDefined();
    expect(raydium).toBeDefined();
    if (jupiter === undefined || raydium === undefined) return;

    const filledMetrics = {
      fillCount: 25,
      medianLandedVsQuotedBps: 4,
      beatQuoteRateBps: 9_200,
      beatQuoteRate: 0.92,
    };
    const emptyMetrics = {
      fillCount: 0,
      medianLandedVsQuotedBps: null,
      beatQuoteRateBps: null,
      beatQuoteRate: null,
    };

    const cardWithFills = markup(
      <ProviderCard
        profile={jupiter}
        view={{ id: "jupiter", enabled: true, needsKey: false }}
        delivery={filledMetrics}
      />,
    );
    expect(cardWithFills).toContain("Verified Fill Reliability");
    expect(cardWithFills).toContain("92.0% beat");
    expect(cardWithFills).toContain("+4 bps");
    expect(cardWithFills).toContain("25 fills");
    expect(cardWithFills).not.toMatch(/ style\s*=/);

    const cardEmpty = markup(
      <ProviderCard
        profile={raydium}
        view={{ id: "raydium", enabled: true, needsKey: false }}
        delivery={emptyMetrics}
      />,
    );
    expect(cardEmpty).toContain("No fills yet");
    expect(cardEmpty).toContain("—");
    expect(cardEmpty).not.toContain("0%");
    expect(cardEmpty).not.toContain("0.0%");

    const listDir = markup(
      <ApiProvider>
        <ProvidersDirectory
          initialView="list"
          initialDelivery={{
            global: filledMetrics,
            providers: { jupiter: filledMetrics, raydium: emptyMetrics },
            sinceMs: null,
          }}
        />
      </ApiProvider>,
    );
    expect(listDir).toContain("Verified Fill Reliability");
    expect(listDir).toContain("92.0%");
    expect(listDir).toContain("+4 bps");
    expect(listDir).toContain("25 fills");
    expect(listDir).toContain("No fills yet");
    expect(listDir).not.toMatch(/ style\s*=/);
  });

  it("maps every spot provider and perps venue to an existing self-hosted brand PNG", () => {
    const dir = join(import.meta.dirname, "../../public/brand/sources");
    for (const id of PROVIDER_ORDER) {
      const file = PROVIDER_LOGO_FILE[id];
      expect(file, `spot provider ${id}`).toBeDefined();
      expect(existsSync(join(dir, `${file}.png`)), `${file}.png`).toBe(true);
    }
    for (const venue of PERPS_VENUE_META) {
      const file = PERPS_LOGO_FILE[venue.id];
      expect(file, `perps venue ${venue.id}`).toBeDefined();
      expect(existsSync(join(dir, `${file}.png`)), `${file}.png`).toBe(true);
    }
  });
});
