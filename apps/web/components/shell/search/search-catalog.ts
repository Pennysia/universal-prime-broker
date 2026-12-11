import { TOKEN_CATEGORIES, type TokenCategory } from "../../../lib/market/catalog";

export interface SearchCategoryEntry {
  readonly slug: string;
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

const CATEGORY_META: Readonly<Record<TokenCategory, readonly [string, readonly string[]]>> = {
  token: ["tokens", ["solana", "defi", "core", "l1"]],
  stable: ["stables", ["usdc", "usdt", "dollar", "peg", "stablecoins"]],
  meme: ["memes", ["memecoins", "bonk", "wif", "community"]],
  lst: ["lsts", ["lst", "msol", "staking", "yield", "liquid-staking"]],
};

export const SEARCH_CATEGORIES: readonly SearchCategoryEntry[] = [
  {
    slug: "trending",
    label: "Trending",
    about: "Reviewed Solana tokens ranked by 24-hour spot volume",
    keywords: ["volume", "popular", "active", "feed"],
  },
  {
    slug: "hot",
    label: "Hot",
    about: "Non-stable Solana tokens with the largest 24-hour moves",
    keywords: ["movers", "gainers", "losers", "volatile"],
  },
  ...TOKEN_CATEGORIES.map((category) => {
    const [slug, keywords] = CATEGORY_META[category.id];
    return { slug, label: category.label, about: category.about, keywords };
  }),
];

export const QUICK_ROUTES: readonly QuickRouteEntry[] = [
  {
    href: "/swap",
    label: "Swap",
    description: "Compare live quotes across 15 Solana sources",
    keywords: ["trade", "exchange", "quote", "spot", "buy", "sell"],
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
];
