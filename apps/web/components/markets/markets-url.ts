import type { MarketsNewsFeed } from "./MarketsNewsHub";
import type { MarketsSectionId } from "./MarketsSectionTabs";

const VALID_SECTIONS: Readonly<Record<string, MarketsSectionId>> = {
  overview: "overview",
  discover: "overview",
  universe: "universe",
  pools: "pools",
  rwa: "rwa",
  rwas: "rwa",
  treasuries: "treasuries",
  calendar: "calendar",
  news: "news",
  insights: "news",
  articles: "articles",
};

const HASH_TO_SECTION: Readonly<Record<string, MarketsSectionId>> = {
  "#overview": "overview",
  "#health": "overview",
  "#discover": "overview",
  "#universe": "universe",
  "#pools": "pools",
  "#rwa": "rwa",
  "#rwas": "rwa",
  "#treasuries": "treasuries",
  "#calendar": "calendar",
  "#events": "calendar",
  "#trending": "overview",
  "#movers": "overview",
  "#news": "news",
  "#insights": "news",
  "#articles": "articles",
};

/** Parses `?tab=...` or `#universe`/`#pools`/`#calendar`/`#news`/`#articles` deep links into a section id. */
export function parseMarketsSectionFromUrl(search: string, hash: string): MarketsSectionId | null {
  const rawTab = new URLSearchParams(search).get("tab")?.trim().toLowerCase() ?? "";
  const fromQuery = VALID_SECTIONS[rawTab];
  if (fromQuery !== undefined) return fromQuery;
  return HASH_TO_SECTION[hash.trim().toLowerCase()] ?? null;
}

/** Parses `?feed=insights` / `?tab=insights` / `#insights` into the News tab sub-feed. */
export function parseMarketsNewsFeedFromUrl(search: string, hash: string): MarketsNewsFeed {
  const params = new URLSearchParams(search);
  const feed = (params.get("feed") ?? params.get("sub") ?? "").trim().toLowerCase();
  const tab = (params.get("tab") ?? "").trim().toLowerCase();
  if (feed === "insights" || tab === "insights" || hash.trim().toLowerCase() === "#insights") {
    return "insights";
  }
  return "all";
}

/** Builds clean shareable `/markets?...` URL omitting the default `overview` tab and `all` news feed. */
export function buildMarketsUrl(
  section: MarketsSectionId,
  newsFeed: MarketsNewsFeed = "all",
): string {
  if (section === "overview") return "/markets";
  if (section === "news" && newsFeed === "insights") return "/markets?tab=news&feed=insights";
  return `/markets?tab=${section}`;
}

/** Resolves legacy `/news` & `/news?tab=insights` URLs into the consolidated `/markets` tabs. */
export function resolveLegacyNewsRedirect(tabParam?: string | string[]): string {
  const raw = Array.isArray(tabParam) ? tabParam[0] : tabParam;
  const tab = raw?.trim().toLowerCase() ?? "";
  if (tab === "insights") return "/markets?tab=news&feed=insights";
  if (tab === "articles") return "/markets?tab=articles";
  return "/markets?tab=news";
}
