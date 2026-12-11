"use client";

import { useResource } from "../../lib/api/useResource";
import { Footer, LEGAL_LINKS } from "./Footer";

/** The footer with the attribution lines from /api/v1/meta and legal disclosure links. */
export function SiteFooter() {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  return <Footer lines={meta.data?.attribution ?? null} legalLinks={LEGAL_LINKS} />;
}
