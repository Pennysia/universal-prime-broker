"use client";

import { useResource } from "../../lib/api/useResource";
import { Footer, LEGAL_LINKS, SITE_LINKS } from "./Footer";

const SITE_NOTICE =
  "Non-custodial Solana spot swap router and execution audit. Pennysia adds no fee, never holds funds, and enforces your signed minimum on-chain. Not investment advice.";

/** The footer with notice, site & legal links, and attribution lines from /api/v1/meta. */
export function SiteFooter() {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  return (
    <Footer
      lines={meta.data?.attribution ?? null}
      navLinks={SITE_LINKS}
      legalLinks={LEGAL_LINKS}
      notice={SITE_NOTICE}
    />
  );
}
