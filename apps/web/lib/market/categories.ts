/**
 * Token category metadata and classification across all eight Pennysia market categories.
 */

export type TokenCategory =
  | "token"
  | "stable"
  | "wrapped"
  | "lst"
  | "meme"
  | "stock"
  | "fund"
  | "commodity";

export interface TokenCategoryMeta {
  readonly id: TokenCategory;
  readonly slug: string;
  readonly label: string;
  readonly about: string;
}

export const TOKEN_CATEGORIES: readonly TokenCategoryMeta[] = [
  {
    id: "token",
    slug: "token",
    label: "Token",
    about: "Crypto tokens, biggest first.",
  },
  {
    id: "stable",
    slug: "stablecoin",
    label: "Stablecoin",
    about: "Dollar stablecoins, biggest first.",
  },
  {
    id: "wrapped",
    slug: "wrapped",
    label: "Wrapped",
    about: "Wrapped and bridged assets from other chains, biggest first.",
  },
  {
    id: "lst",
    slug: "lst",
    label: "LST",
    about: "Liquid staking tokens, biggest first.",
  },
  {
    id: "meme",
    slug: "meme",
    label: "Meme",
    about: "Meme coins, biggest first.",
  },
  {
    id: "stock",
    slug: "stock",
    label: "Stock",
    about: "Tokenized stocks, biggest first.",
  },
  {
    id: "fund",
    slug: "fund",
    label: "Fund",
    about: "Fund and pool tokens, biggest first.",
  },
  {
    id: "commodity",
    slug: "commodity",
    label: "Commodity",
    about: "Tokenized commodities, biggest first.",
  },
];

export const CATEGORY_BY_SYMBOL: Readonly<Record<string, TokenCategory>> = {
  // Token
  SOL: "token",
  JUP: "token",
  JTO: "token",
  PYTH: "token",
  RAY: "token",
  ORCA: "token",
  KMNO: "token",
  MPLX: "token",
  MET: "token",
  DBR: "token",
  ORE: "token",
  PUMP: "token",
  BP: "token",
  SKR: "token",
  ARC: "token",
  // Stablecoin
  USDC: "stable",
  USDT: "stable",
  PYUSD: "stable",
  USDG: "stable",
  USD1: "stable",
  USDS: "stable",
  EURC: "stable",
  CASH: "stable",
  JUPUSD: "stable",
  // Wrapped
  CBBTC: "wrapped",
  WBTC: "wrapped",
  ETH: "wrapped",
  ZEC: "wrapped",
  HYPE: "wrapped",
  // LST
  MSOL: "lst",
  JITOSOL: "lst",
  JUPSOL: "lst",
  BNSOL: "lst",
  DSOL: "lst",
  INF: "lst",
  BSOL: "lst",
  PSOL: "lst",
  BBSOL: "lst",
  HSOL: "lst",
  // Meme
  BONK: "meme",
  WIF: "meme",
  TRUMP: "meme",
  PENGU: "meme",
  FARTCOIN: "meme",
  USELESS: "meme",
  JELLYJELLY: "meme",
  // Stock
  AAPLX: "stock",
  MSFTX: "stock",
  GOOGLX: "stock",
  AMZNX: "stock",
  NVDAX: "stock",
  METAX: "stock",
  TSLAX: "stock",
  SPYX: "stock",
  QQQX: "stock",
  CRCLX: "stock",
  MSTRX: "stock",
  GMEX: "stock",
  SPCX: "stock",
  TTWO: "stock",
  NVDA: "stock",
  TSLA: "stock",
  AMZN: "stock",
  AMD: "stock",
  SKHY: "stock",
  // Fund
  JLP: "fund",
  // Commodity
  GLDX: "commodity",
};

/** Stablecoins pegged to a non-USD currency (excluded from $1 peg watch checks). */
export const NON_USD_STABLE_SYMBOLS: ReadonlySet<string> = new Set(["EURC"]);

/** Classifies a token symbol into its Pennysia market category. */
export const tokenCategory = (symbol: string): TokenCategory =>
  CATEGORY_BY_SYMBOL[symbol.toUpperCase()] ?? "token";

/** True when a token is a US-dollar-pegged stablecoin. */
export const isDollarStable = (symbol: string): boolean => {
  const upper = symbol.toUpperCase();
  return tokenCategory(upper) === "stable" && !NON_USD_STABLE_SYMBOLS.has(upper);
};

export const categoryLabelOf = (id: TokenCategory): string =>
  TOKEN_CATEGORIES.find((c) => c.id === id)?.label ?? "Token";
