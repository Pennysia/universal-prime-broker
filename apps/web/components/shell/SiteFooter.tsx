"use client";

import { useResource } from "../../lib/api/useResource";
import { Footer, type FooterDisclaimer, LEGAL_LINKS, SITE_LINKS } from "./Footer";

const SITE_NOTICE =
  "Non-custodial Solana spot and perpetuals router with fill-quality audit. Pennysia adds no fee, never holds funds, and enforces your signed minimum on-chain.";

const SITE_DISCLAIMER: FooterDisclaimer = {
  href: "/terms",
  label: "IMPORTANT DISCLAIMER:",
  text: "All market data, quotes, analytics, news, and execution tools on Pennysia are provided for general informational and self-directed software use only, sourced from third-party data providers and liquidity venues. We make no warranties of any kind regarding accuracy, completeness, availability, or timeliness. Nothing on this site constitutes financial, investment, legal, or tax advice, or a solicitation or offer to buy or sell any asset. Pennysia is a non-custodial software interface—we never hold your funds or act as a fiduciary or counterparty—and every on-chain spot swap or perpetuals transaction you sign is executed directly from your wallet and is irreversible. Trading digital assets and leveraged perpetuals involves substantial risk of loss, including slippage, liquidation, smart-contract, and network risk. Conduct your own research and consult a qualified advisor before making any decision.",
};

/** The footer with notice, site & legal links, attribution lines, and legal disclaimer. */
export function SiteFooter() {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  return (
    <Footer
      lines={meta.data?.attribution ?? null}
      navLinks={SITE_LINKS}
      legalLinks={LEGAL_LINKS}
      notice={SITE_NOTICE}
      disclaimer={SITE_DISCLAIMER}
    />
  );
}
