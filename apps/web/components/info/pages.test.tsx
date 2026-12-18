import { PROVIDER_ORDER } from "@upb/core/model/offer";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import FaqPage from "../../app/faq/page";
import TokenPage from "../../app/t/[symbol]/page";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { PROVIDER_PROFILES, providerProfile } from "../../lib/providers/catalog";
import { markup } from "../../lib/ui/testing";
import { ExplorePageView } from "../pages/ExplorePageView";
import { ProviderDetail } from "../providers/ProviderDetail";
import { Announcement } from "../shell/Announcement";
import { BrandMenu } from "../shell/BrandMenu";
import { CategoryBar } from "../shell/CategoryBar";
import { IntroButton } from "../shell/IntroButton";
import { SiteMenu } from "../shell/SiteMenu";
import { HomeHeroFacts, TokenShowcase } from "../trade/TokenShowcase";

describe("Pennysia shell and showcase components", () => {
  it("renders Announcement, BrandMenu, IntroButton, SiteMenu, and CategoryBar cleanly", () => {
    const html = markup(
      <>
        <Announcement />
        <BrandMenu />
        <IntroButton initialOpen />
        <SiteMenu />
        <CategoryBar pathname="/category/tokens" />
      </>,
    );
    expect(html).toContain("zero platform fee");
    expect(html).toContain("/brand/logo-on-light.svg");
    expect(html).toContain("Welcome to Pennysia");
    expect(html).toContain('aria-label="Menu"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('href="/explore?tab=rankings#trending"');
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders HomeHeroFacts and TokenShowcase with all reviewed tokens and trust items", () => {
    const html = markup(
      <>
        <HomeHeroFacts />
        <TokenShowcase />
      </>,
    );
    expect(html).toContain("tokens to swap");
    expect(html).toContain("Built to be relied on");
    for (const token of REVIEWED_TOKENS) {
      expect(html).toContain(`/t/${token.symbol}`);
    }
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("Pennysia provider catalog and pages", () => {
  it("covers every provider in PROVIDER_ORDER", () => {
    expect(PROVIDER_PROFILES).toHaveLength(43);
    expect(PROVIDER_PROFILES.map((p) => p.id)).toEqual([...PROVIDER_ORDER]);
    expect(providerProfile("unknown-provider")).toBeNull();
    expect(providerProfile("direct_amm")).toBeNull();
    expect(providerProfile("raydium_cpmm")?.name).toBe("Raydium CPMM");
    expect(providerProfile("sanctum_infinity")?.name).toBe("Sanctum Infinity");
    expect(providerProfile("omnipair")?.name).toBe("Omnipair");
  });

  it("renders /explore?tab=providers and /providers/[id] without inline styles", () => {
    const dirHtml = markup(
      <ApiProvider>
        <ExplorePageView initialSection="providers" />
      </ApiProvider>,
    );
    expect(dirHtml).not.toContain(">All venues<");
    expect(dirHtml).toContain(">Track record<");
    expect(dirHtml).toContain('aria-label="Filter providers by category"');
    expect(dirHtml).toContain('aria-label="Live system status"');
    expect(dirHtml).not.toContain("Delivery track record");
    expect(dirHtml).toContain("Jupiter");
    expect(dirHtml).toContain("Hashflow");
    expect(dirHtml).toContain("Raydium CPMM");
    expect(dirHtml).toContain("Orca Whirlpool");
    expect(dirHtml).toContain("Sanctum Infinity");
    expect(dirHtml).toContain("Manifest");
    expect(dirHtml).toContain("GMTrade");
    expect(dirHtml).toContain("Bulk");
    expect(dirHtml).toContain("Bullet");
    expect(dirHtml).not.toContain("Backpack");
    for (const internal of [
      "Keyless",
      "API key",
      "Needs API key",
      "CoinGecko plan",
      "/api/v1/meta",
      "Admin Console",
      'href="/admin"',
    ]) {
      expect(dirHtml).not.toContain(internal);
    }
    expect(dirHtml).not.toMatch(/ style\s*=/);

    for (const id of ["jupiter", "zerox", "raydium_cpmm"] as const) {
      const profile = providerProfile(id);
      expect(profile).not.toBeNull();
      if (profile !== null) {
        const detailHtml = markup(
          <ApiProvider>
            <ProviderDetail profile={profile} />
          </ApiProvider>,
        );
        expect(detailHtml).toContain(`<h1>${profile.name}</h1>`);
        expect(detailHtml).toContain("How Pennysia uses it");
        expect(detailHtml).toContain("Venue type");
        expect(detailHtml).toContain('role="tablist"');
        expect(detailHtml).toContain(">Overview<");
        expect(detailHtml).toContain(">Supported tokens<");
        expect(detailHtml).toContain(">Delivery record<");
        if (profile.x !== undefined) {
          expect(detailHtml).toContain("M18.244 2.25h3.308");
          expect(detailHtml).not.toContain("M4 4l16 16M20 4L4 20");
        }
        for (const internal of [
          "Keyless",
          "API key",
          "Needs API key",
          ".env",
          "ZEROX_API_KEY",
          "/api/v1/meta",
        ]) {
          expect(detailHtml).not.toContain(internal);
        }
        expect(detailHtml).not.toMatch(/ style\s*=/);
      }
    }
  });
});

describe("Pennysia token and informational pages", () => {
  it("renders /t/SOL with verified badge, copy address, and token rail", async () => {
    const node = await TokenPage({ params: Promise.resolve({ symbol: "SOL" }) });
    const html = markup(<ApiProvider>{node}</ApiProvider>);
    expect(html).toContain("Solana");
    expect(html).toContain("/brand/verified-badge.png");
    expect(html).toContain("Token details");
    expect(html).toContain("Safety &amp; execution checks");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders /faq in two-column sidebar FAQ layout with topics, breadcrumb, and Q&A articles", () => {
    const html = markup(<FaqPage />);
    expect(html).toContain('aria-label="FAQ topics"');
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).not.toContain("All Topics");
    expect(html).toContain("43 independent spot liquidity sources and 13 perpetual");
    expect(html).not.toContain(" 0 perpetual");
    for (const expected of [
      "Frequently Asked Questions",
      "Getting Started",
      "Spot Swaps &amp; Routing",
      "Perpetual Futures",
      "Fees &amp; Pricing",
      "Safety &amp; Security",
      "Fill Report &amp; Methodology",
      "Troubleshooting",
      "What is Pennysia?",
      "Does Pennysia ever hold my funds or private keys?",
      'data-open="true"',
      'data-open="false"',
    ]) {
      expect(html).toContain(expected);
    }
    // Every sidebar topic displays an expandable dropdown chevron toggle.
    expect((html.match(/aria-label="(Collapse|Expand) [^"]+ menu"/g) ?? []).length).toBe(8);
    expect(html).not.toContain('href="/providers"');
    expect(html).not.toContain('href="/terms"');
    expect(html).not.toContain('href="/privacy"');
    expect(html).not.toMatch(/ style\s*=/);
  });
});
