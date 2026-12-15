import type { MetadataRoute } from "next";

const SITE_ORIGIN = "https://pennysia.com";

/** Standard robots.txt allowing public storefront pages and disallowing API and internal routes. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/internal/", "/admin/"],
      },
    ],
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
  };
}
