import { decode } from "@upb/core/contract/codec";
import { META_EXAMPLE } from "@upb/core/contract/examples/meta";
import { type MetaView, MetaViewSchema } from "@upb/core/contract/meta";
import { describe, expect, it } from "vitest";
import PrivacyPage from "../../app/privacy/page";
import TermsPage from "../../app/terms/page";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { structure } from "../../lib/ui/testing";
import { Footer, LEGAL_LINKS } from "./Footer";
import { SiteFooter } from "./SiteFooter";

function constructedMeta(): MetaView {
  const decoded = decode(MetaViewSchema, JSON.stringify(META_EXAMPLE));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

describe("Footer legal links", () => {
  it("renders /terms and /privacy links alongside attribution when legalLinks are provided", () => {
    const html = structure(
      <Footer lines={constructedMeta().attribution} legalLinks={LEGAL_LINKS} />,
    );
    expect(html).toContain('href="https://www.coingecko.com/en/api/"');
    expect(html).toContain('<a href="/terms">Terms</a>');
    expect(html).toContain('<a href="/privacy">Privacy</a>');
  });

  it("omits legal links and disclaimer when omitted", () => {
    const omitted = structure(<Footer lines={null} />);
    const empty = structure(<Footer lines={null} legalLinks={[]} />);
    expect(omitted).not.toContain('href="/terms"');
    expect(omitted).not.toContain('href="/privacy"');
    expect(omitted).not.toContain("IMPORTANT DISCLAIMER:");
    expect(empty).toBe(omitted);
  });

  it("SiteFooter links to /terms, /privacy, and renders the IMPORTANT DISCLAIMER disclosure", () => {
    const html = structure(
      <ApiProvider>
        <SiteFooter />
      </ApiProvider>,
    );
    expect(html).toContain('href="https://www.coingecko.com/en/api/"');
    expect(html).toContain('<a href="/faq">FAQ</a>');
    expect(html).not.toContain('href="/providers"');
    expect(html).not.toContain("Providers &amp; Status");
    expect(html).toContain('<a href="/terms">Terms</a>');
    expect(html).toContain('<a href="/privacy">Privacy</a>');
    expect(html).toContain('<a href="/terms">IMPORTANT DISCLAIMER:</a>');
    expect(html).toContain("non-custodial software interface");
    expect(html).toContain("spot swap or perpetuals transaction");
    expect(html).toContain("irreversible");
    expect(html).toContain("substantial risk of loss");
    expect(html).not.toContain("Non-custodial Solana spot and perpetuals router");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("Legal pages", () => {
  it("TermsPage renders key non-custodial, mainnet risk, data, and jurisdiction disclosures", () => {
    const html = structure(<TermsPage />);
    expect(html).toContain("<h1>Terms of Use</h1>");
    expect(html).toContain("non-custodial");
    expect(html).toContain("irreversible");
    expect(html).toContain("CoinGecko");
    expect(html).toContain("GeckoTerminal");
    expect(html).toContain("OFAC");
    expect(html).toContain('<a href="/privacy">Privacy Notice</a>');
  });

  it("PrivacyPage renders no-cookie, localStorage, third-party, and jurisdiction disclosures", () => {
    const html = structure(<PrivacyPage />);
    expect(html).toContain("<h1>Privacy Notice</h1>");
    expect(html).toContain("localStorage");
    expect(html).toContain("Solana RPC");
    expect(html).toContain("CoinGecko");
    expect(html).toContain("GeckoTerminal");
    expect(html).toContain("24 hours");
    expect(html).toContain('<a href="/terms">Terms of Use</a>');
  });
});
