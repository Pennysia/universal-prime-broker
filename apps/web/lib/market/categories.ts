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
    about: "Tokenized ETFs, treasury funds, and index portfolios, biggest first.",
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
  JLP: "token",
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
  // Fund (ETFs, treasury funds, and index portfolios)
  SPYX: "fund",
  QQQX: "fund",
  // Commodity
  GLDX: "commodity",
  PAXG: "commodity",
  XAUT0: "commodity",
  XAUT: "commodity",
  XAUM: "commodity",
  SLVON: "commodity",
};

/** Stablecoins pegged to a non-USD currency (excluded from $1 peg watch checks). */
export const NON_USD_STABLE_SYMBOLS: ReadonlySet<string> = new Set(["EURC"]);

/** Classifies a token symbol into its Pennysia market category. */
export const tokenCategory = (symbol: string): TokenCategory =>
  CATEGORY_BY_SYMBOL[symbol.toUpperCase()] ?? "token";

const EXTRA_STABLES: ReadonlySet<string> = new Set(
  "DAI FDUSD USDE SUSDE USYC AUSD USX USDY UXD USDH USDP TUSD FRAX GUSD LUSD CRVUSD RLUSD EURS AGEUR GYEN ZUSD".split(
    " ",
  ),
);

const EXTRA_FUNDS: ReadonlySet<string> = new Set(
  "BUIDL USTB JAAA OUSG ACRED VBILL HINC DEJAAA IVVON SPYON QQQON SGOVON TLTON IEFAON AGGON BLKGRWON BRAINON MAG7XON".split(
    " ",
  ),
);

const EXTRA_COMMODITIES: ReadonlySet<string> = new Set(
  "PAXG XAUT XAUT0 XAUM GLDX SLVX SLVON".split(" "),
);

const EXTRA_WRAPPED: ReadonlySet<string> = new Set(
  "WETH WBNB WAVAX WMATIC WPOL TBTC ZBTC SBTC FBTC SOLVBTC LBTC EZETH WEETH WSTETH CBETH RETH".split(
    " ",
  ),
);

const EXTRA_MEMES: ReadonlySet<string> = new Set(
  "POPCAT MEW PNUT GOAT BOME MOODENG GIGA SPX AI16Z ACT CHILLGUY FWOG SLERF MICHI PONKE MYRO SAMO WEN MOTHER BRETT MELANIA VINE PIPPIN ZEREBRO GRIFFAIN SWARMS ALCH DOGE SHIB PEPE FLOKI MOG NEIRO TURBO BORK RETARDIO SIGMA LOCKIN AURA TROLL CHEX KAMA BODEN TREMP CWIF MANEKI BILLY MUMU SC HARAMBE HOBBES DADDY NUB ANALOS SILLY PUFF GME TOBY".split(
    " ",
  ),
);

const LST_SUFFIX_RE = /^[A-Z0-9]{1,8}SOL$/;

/**
 * Classifies both curated reviewed symbols and CoinGecko Solana ecosystem tokens
 * into one of Pennysia's 8 market categories using deterministic symbol/name rules.
 */
export function inferTokenCategory(symbol: string, name = ""): TokenCategory {
  const upper = symbol.trim().toUpperCase();
  const exact = CATEGORY_BY_SYMBOL[upper];
  if (exact !== undefined) return exact;

  const lowerName = name.trim().toLowerCase();
  if (EXTRA_COMMODITIES.has(upper) || lowerName.includes("gold") || lowerName.includes("silver")) {
    return "commodity";
  }
  if (
    EXTRA_FUNDS.has(upper) ||
    lowerName.includes("tokenized etf") ||
    /\betf\b/.test(lowerName) ||
    /\bfund\b/.test(lowerName) ||
    lowerName.includes("portfolio")
  ) {
    return "fund";
  }
  if (
    EXTRA_STABLES.has(upper) ||
    lowerName.includes("stablecoin") ||
    (upper.includes("USD") && (lowerName.includes("dollar") || lowerName.includes("usd")))
  ) {
    return "stable";
  }
  if (
    (upper !== "SOL" && upper !== "WSOL" && LST_SUFFIX_RE.test(upper)) ||
    lowerName.includes("staked sol") ||
    lowerName.includes("liquid staking")
  ) {
    return "lst";
  }
  if (
    EXTRA_WRAPPED.has(upper) ||
    lowerName.startsWith("wrapped ") ||
    lowerName.includes("(wormhole)") ||
    lowerName.includes("(portal)") ||
    lowerName.includes("bridged ")
  ) {
    return "wrapped";
  }
  if (
    lowerName.includes("xstock") ||
    lowerName.includes("tokenized stock") ||
    lowerName.includes("(ondo tokenized)")
  ) {
    return "stock";
  }
  if (
    EXTRA_MEMES.has(upper) ||
    lowerName.includes("dogwif") ||
    lowerName.includes("pepe") ||
    lowerName.includes("doge") ||
    lowerName.includes("shiba") ||
    lowerName.includes("inu") ||
    lowerName.includes("cat in a") ||
    lowerName.includes("meme")
  ) {
    return "meme";
  }
  return "token";
}

/** True when a token is a US-dollar-pegged stablecoin. */
export const isDollarStable = (symbol: string): boolean => {
  const upper = symbol.toUpperCase();
  return tokenCategory(upper) === "stable" && !NON_USD_STABLE_SYMBOLS.has(upper);
};

export const categoryLabelOf = (id: TokenCategory): string =>
  TOKEN_CATEGORIES.find((c) => c.id === id)?.label ?? "Token";
