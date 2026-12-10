"use client";

import { useResource } from "../../lib/api/useResource";
import { Footer } from "./Footer";

/** The footer with the attribution lines from /api/v1/meta. */
export function SiteFooter() {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  return <Footer lines={meta.data?.attribution ?? null} />;
}
