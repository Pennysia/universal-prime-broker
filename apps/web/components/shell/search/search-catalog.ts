import { TOKEN_CATEGORIES, type TokenCategory } from "../../../lib/market/catalog";

export interface SearchCategoryEntry {
  readonly slug: string;
  readonly href: string;
  readonly label: string;
  readonly about: string;
  readonly keywords: readonly string[];
}

export interface QuickRouteEntry {
  readonly href: string;
  readonly label: string;
  readonly description: string;
  readonly keywords: readonly string[];
}

const CATEGORY_KEYWORDS: Readonly<Record<TokenCategory, readonly string[]>> = {
  token: ["tokens", "solana", "defi", "core", "l1", "crypto"],
  stable: ["stables", "stablecoins", "usdc", "usdt", "dollar", "peg", "eurc"],
  wrapped: ["btc", "eth", "cbbtc", "wbtc", "bridged", "cross-chain"],
  lst: ["lsts", "msol", "jitosol", "jupsol", "staking", "yield", "liquid-staking"],
  meme: ["memes", "memecoins", "bonk", "wif", "trump", "pengu", "community"],
  stock: ["stocks", "xstocks", "equities", "mag7", "aapl", "nvda", "tsla", "spy", "qqq"],
  fund: ["funds", "jlp", "pool", "index", "etf"],
  commodity: ["commodities", "gold", "gldx", "metals"],
};

export const SEARCH_CATEGORIES: readonly SearchCategoryEntry[] = [
  {
    slug: "trending",
    href: "/explore?tab=rankings#trending",
    label: "Trending",
    about: "Reviewed Solana tokens ranked by 24-hour spot volume",
    keywords: ["volume", "popular", "active", "feed"],
  },
  {
    slug: "hot",
    href: "/explore?tab=rankings#gainers",
    label: "Hot",
    about: "Non-stable Solana tokens with the largest 24-hour moves",
    keywords: ["movers", "losers", "volatile"],
  },
  {
    slug: "gainers",
    href: "/explore?tab=rankings#gainers",
    label: "Top Gainers",
    about: "Non-stable Solana tokens ranked by largest 24-hour price gains",
    keywords: ["gainers", "top-gainers", "winners", "rising", "green"],
  },
  ...TOKEN_CATEGORIES.map((category) => ({
    slug: category.slug,
    href: `/explore?cat=${encodeURIComponent(category.id)}`,
    label: category.label,
    about: category.about,
    keywords: CATEGORY_KEYWORDS[category.id],
  })),
];

export const QUICK_ROUTES: readonly QuickRouteEntry[] = [
  {
    href: "/t/SOL",
    label: "Trade",
    description: "Trade spot & perps across Solana venues",
    keywords: ["swap", "trade", "exchange", "quote", "spot", "buy", "sell"],
  },
  {
    href: "/report",
    label: "Fill Report",
    description: "Audit a Solana wallet's past swap execution",
    keywords: ["audit", "receipt", "slippage", "history", "wallet"],
  },
  {
    href: "/compare",
    label: "Compare",
    description: "Compare up to four Solana tokens side by side",
    keywords: ["chart", "rebased", "benchmark", "basket", "bundle"],
  },
  {
    href: "/portfolio",
    label: "Portfolio",
    description: "View connected wallet balances and holdings",
    keywords: ["balances", "holdings", "wallet", "account"],
  },
  {
    href: "/markets",
    label: "Markets",
    description: "Macro, sentiment, news, and 200+ Solana assets",
    keywords: [
      "macro",
      "intelligence",
      "sentiment",
      "news",
      "gainers",
      "losers",
      "universe",
      "ecosystem",
    ],
  },
  {
    href: "/perps",
    label: "Perps",
    description: "Perpetual markets and leverage overview",
    keywords: ["perpetuals", "futures", "leverage", "funding"],
  },
  {
    href: "/new-tokens",
    label: "New Tokens",
    description: "Recently launched Solana token discovery",
    keywords: ["launches", "fresh", "new", "listings"],
  },
  {
    href: "/explore?tab=rankings",
    label: "Rankings",
    description: "Top 10 Trending, Gainers, Losers, and Newly Listed by category",
    keywords: ["ranking", "rankings", "leaderboard", "top 10", "gainers", "losers", "trending"],
  },
];
