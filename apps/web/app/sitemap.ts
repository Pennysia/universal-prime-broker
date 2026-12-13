import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { MetadataRoute } from "next";
import { CATEGORY_PAGES, categoryHref } from "../components/pages/category-slugs";
import { PROVIDER_PROFILES, providerPath, tokenPath } from "../lib/providers/catalog";

const SITE_ORIGIN = "https://pennysia.com";

interface StaticSitemapRoute {
  readonly path: string;
  readonly changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
  readonly priority: number;
}

const STATIC_ROUTES: readonly StaticSitemapRoute[] = [
  { path: "/", changeFrequency: "hourly", priority: 1.0 },
  { path: "/markets", changeFrequency: "hourly", priority: 0.95 },
  { path: "/screener", changeFrequency: "hourly", priority: 0.92 },
  { path: "/swap", changeFrequency: "hourly", priority: 0.9 },
  { path: "/perps", changeFrequency: "hourly", priority: 0.85 },
  { path: "/new-tokens", changeFrequency: "hourly", priority: 0.8 },
  { path: "/report", changeFrequency: "daily", priority: 0.9 },
  { path: "/compare", changeFrequency: "daily", priority: 0.8 },
  { path: "/providers", changeFrequency: "weekly", priority: 0.8 },
  { path: "/portfolio", changeFrequency: "daily", priority: 0.6 },
  { path: "/bookmarks", changeFrequency: "daily", priority: 0.5 },
  { path: "/how-it-works", changeFrequency: "monthly", priority: 0.6 },
  { path: "/methodology", changeFrequency: "monthly", priority: 0.6 },
  { path: "/status", changeFrequency: "hourly", priority: 0.5 },
  { path: "/help", changeFrequency: "monthly", priority: 0.5 },
  { path: "/privacy", changeFrequency: "yearly", priority: 0.3 },
  { path: "/terms", changeFrequency: "yearly", priority: 0.3 },
];

/** Dynamic sitemap covering static routes, reviewed token pages, categories, and providers. */
export default function sitemap(): MetadataRoute.Sitemap {
  const staticEntries: MetadataRoute.Sitemap = STATIC_ROUTES.map((route) => ({
    url: `${SITE_ORIGIN}${route.path}`,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));

  const categoryEntries: MetadataRoute.Sitemap = CATEGORY_PAGES.map((category) => ({
    url: `${SITE_ORIGIN}${categoryHref(category.slug)}`,
    changeFrequency: "hourly",
    priority: 0.8,
  }));

  const tokenEntries: MetadataRoute.Sitemap = REVIEWED_TOKENS.map((token) => ({
    url: `${SITE_ORIGIN}${tokenPath(token.symbol)}`,
    changeFrequency: "hourly",
    priority: 0.85,
  }));

  const providerEntries: MetadataRoute.Sitemap = PROVIDER_PROFILES.map((provider) => ({
    url: `${SITE_ORIGIN}${providerPath(provider.id)}`,
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  return [...staticEntries, ...categoryEntries, ...tokenEntries, ...providerEntries];
}
