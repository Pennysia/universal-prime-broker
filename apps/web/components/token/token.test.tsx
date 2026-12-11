import type { WalletBalances } from "@upb/core/contract/balances";
import { META_EXAMPLE } from "@upb/core/contract/examples/meta";
import { QUOTE_BOOK_EXAMPLE } from "@upb/core/contract/examples/quote";
import { SOL_MINT, SOL_RESERVE_LAMPORTS } from "@upb/core/fees";
import type { Lamports, Raw, TokenInfo, UnixMs, Wallet } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import TokenPage from "../../app/t/[symbol]/page";
import { ApiProvider } from "../../lib/api/ApiProvider";
import type { TokenMarketData } from "../../lib/market/catalog";
import { ctaState } from "../../lib/trade/cta";
import { DEFAULT_SLIPPAGE_BPS } from "../../lib/trade/store";
import { decodeBook, decodeMeta } from "../../lib/trade/testing";
import { markup } from "../../lib/ui/testing";
import { WalletProvider } from "../../lib/wallet/WalletProvider";
import {
  balanceForMint,
  bundleLinkFor,
  categoryMetaFor,
  counterTokenFor,
  estimateUsd,
  percentOfRaw,
  rawToInputText,
  spendableBalance,
} from "./amount-math";
import { BuyBox } from "./BuyBox";
import { ProductTabs } from "./ProductTabs";
import { marketFromProfile, profileToTokenInfo, type TokenProfileData } from "./profile-types";
import { TokenAboutPanel, TokenSafetyPanel } from "./TokenInfoPanels";
import { filterPickerTokens, TokenPickerDialog } from "./TokenPickerDialog";
import { TokenProduct } from "./TokenProduct";
import { TokenRail } from "./TokenRail";
import { TokenSentimentCard } from "./TokenSentimentCard";

const SOL = REVIEWED_TOKENS.find((t) => t.symbol === "SOL") as TokenInfo;
const USDC = REVIEWED_TOKENS.find((t) => t.symbol === "USDC") as TokenInfo;
const JUP = REVIEWED_TOKENS.find((t) => t.symbol === "JUP") as TokenInfo;
const BONK = REVIEWED_TOKENS.find((t) => t.symbol === "BONK") as TokenInfo;
const PUMP = REVIEWED_TOKENS.find((t) => t.symbol === "PUMP") as TokenInfo;

const SAMPLE_WALLET = "11111111111111111111111111111111" as Wallet;

const SAMPLE_BALANCES: WalletBalances = {
  owner: SAMPLE_WALLET,
  lamports: 2_510_000_000n as Lamports,
  tokens: {
    [USDC.mint]: 1_250_500_000n as Raw,
  },
  fetchedAt: 1_700_000_000_000 as UnixMs,
};

const SAMPLE_MARKET = new Map<string, TokenMarketData>([
  [
    SOL.mint,
    {
      mint: SOL.mint,
      priceUsd: 162.45,
      change1hPct: 0.42,
      change24hPct: 4.18,
      change7dPct: 9.5,
      marketCapUsd: 78_200_000_000,
      volume24hUsd: 3_400_000_000,
      high24hUsd: 165.1,
      low24hUsd: 155.8,
      sparkline7d: [150, 152, 156, 159, 162.45],
      observedAt: 1_700_000_000_000,
    },
  ],
  [
    USDC.mint,
    {
      mint: USDC.mint,
      priceUsd: 1.0,
      change1hPct: 0,
      change24hPct: 0.01,
      change7dPct: 0,
      marketCapUsd: 42_000_000_000,
      volume24hUsd: 6_100_000_000,
      high24hUsd: 1.001,
      low24hUsd: 0.999,
      sparkline7d: [1, 1, 1, 1],
      observedAt: 1_700_000_000_000,
    },
  ],
]);

describe("percentage bigint math and fail-closed helpers", () => {
  it("reserves 10_000_000n lamports when selling SOL and never underflows", () => {
    expect(SOL_RESERVE_LAMPORTS).toBe(10_000_000n);
    expect(spendableBalance(2_510_000_000n, SOL_MINT)).toBe(2_500_000_000n);
    expect(spendableBalance(10_000_000n, SOL_MINT)).toBe(0n);
    expect(spendableBalance(5_000_000n, SOL_MINT)).toBe(0n);
    expect(spendableBalance(1_250_500_000n, USDC.mint)).toBe(1_250_500_000n);
    expect(spendableBalance(null, SOL_MINT)).toBeNull();
  });

  it("computes exact floor percentages in pure BigInt including large values", () => {
    const huge = 18_000_000_000_000_000_003n;
    expect(percentOfRaw(huge, 25n)).toBe((huge * 25n) / 100n);
    expect(percentOfRaw(huge, 50n)).toBe((huge * 50n) / 100n);
    expect(percentOfRaw(huge, 75n)).toBe((huge * 75n) / 100n);
    expect(percentOfRaw(huge, 100n)).toBe(huge);
    expect(percentOfRaw(0n, 50n)).toBe(0n);
    expect(percentOfRaw(100n, 0n)).toBe(0n);
  });

  it("formats raw amounts into exact input strings without commas or float drift", () => {
    expect(rawToInputText(1_500_000n, 6)).toBe("1.5");
    expect(rawToInputText(1_000_000n, 6)).toBe("1");
    expect(rawToInputText(123n, 9)).toBe("0.000000123");
    expect(rawToInputText(0n, 6)).toBe("0");
    expect(rawToInputText(2_500_000_000n, 9)).toBe("2.5");
  });

  it("fails closed on missing USD prices or zero amounts", () => {
    expect(estimateUsd(null, 6, 1)).toBeNull();
    expect(estimateUsd(0n, 6, 1)).toBeNull();
    expect(estimateUsd(1_000_000n, 6, null)).toBeNull();
    expect(estimateUsd(1_000_000n, 6, Number.NaN)).toBeNull();
    expect(estimateUsd(250_000_000n, 6, 1)).toBe(250);
  });

  it("reads balances and resolves default counter tokens and categories", () => {
    expect(balanceForMint(null, SOL.mint)).toBeNull();
    expect(balanceForMint(SAMPLE_BALANCES, SOL.mint)).toBe(2_510_000_000n);
    expect(balanceForMint(SAMPLE_BALANCES, USDC.mint)).toBe(1_250_500_000n);
    expect(balanceForMint(SAMPLE_BALANCES, JUP.mint)).toBe(0n);

    expect(counterTokenFor(SOL, REVIEWED_TOKENS)?.symbol).toBe("USDC");
    expect(counterTokenFor(USDC, REVIEWED_TOKENS)?.symbol).toBe("SOL");
    expect(counterTokenFor(SOL, REVIEWED_TOKENS, JUP.mint)?.symbol).toBe("JUP");

    expect(categoryMetaFor("SOL")).toMatchObject({ slug: "token", label: "Token" });
    expect(categoryMetaFor("USDC")).toMatchObject({ slug: "stablecoin", label: "Stablecoin" });
    expect(categoryMetaFor("cbBTC")).toMatchObject({ slug: "wrapped", label: "Wrapped" });
    expect(categoryMetaFor("mSOL")).toMatchObject({ slug: "lst", label: "LST" });
    expect(categoryMetaFor("BONK")).toMatchObject({ slug: "meme", label: "Meme" });
    expect(categoryMetaFor("AAPLx")).toMatchObject({ slug: "stock", label: "Stock" });
    expect(categoryMetaFor("JLP")).toMatchObject({ slug: "fund", label: "Fund" });
    expect(categoryMetaFor("GLDx")).toMatchObject({ slug: "commodity", label: "Commodity" });

    expect(bundleLinkFor("SOL", categoryMetaFor("SOL"), 12)?.href).toBe("/category/token#bundle");
    expect(bundleLinkFor("AAPLx", categoryMetaFor("AAPLx"), 12)?.href).toBe(
      "/category/stock#bundle-mag7",
    );
    expect(bundleLinkFor("SPYx", categoryMetaFor("SPYx"), 12)?.href).toBe("/category/stock#bundle");
    expect(bundleLinkFor("USDC", categoryMetaFor("USDC"), 7)).toBeNull();
    expect(bundleLinkFor("JLP", categoryMetaFor("JLP"), 1)).toBeNull();
  });
});

describe("TokenPickerDialog", () => {
  it("filters tokens by symbol, name, mint, category, and held balances", () => {
    const held = new Set<string>([USDC.mint]);
    expect(filterPickerTokens(REVIEWED_TOKENS, "sol", "all", held).map((t) => t.symbol)).toContain(
      "SOL",
    );
    expect(
      filterPickerTokens(REVIEWED_TOKENS, BONK.mint, "all", held).map((t) => t.symbol),
    ).toEqual(["BONK"]);
    expect(filterPickerTokens(REVIEWED_TOKENS, "", "held", held).map((t) => t.symbol)).toEqual([
      "USDC",
    ]);
    expect(filterPickerTokens(REVIEWED_TOKENS, "", "stable", held).map((t) => t.symbol)).toEqual([
      "USDC",
      "USDT",
      "PYUSD",
      "USDG",
      "USD1",
      "USDS",
      "EURC",
      "CASH",
      "JupUSD",
    ]);
  });

  it("renders trigger chip cleanly with aria-haspopup and zero inline styles", () => {
    const html = markup(
      <TokenPickerDialog
        label="Pay with"
        value={USDC}
        options={REVIEWED_TOKENS}
        balances={SAMPLE_BALANCES}
        marketByMint={SAMPLE_MARKET}
        onPick={() => {}}
      />,
    );
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Pay with: USDC"');
    expect(html).toContain("USDC");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("BuyBox", () => {
  it("renders Spot header, sliding Buy/Sell toggle, balance shortcuts, You get disclosure, and SwapButton", () => {
    const book = decodeBook(QUOTE_BOOK_EXAMPLE);
    const meta = decodeMeta(META_EXAMPLE);
    const offer = book.offers[0] ?? null;
    expect(offer).not.toBeNull();
    const cta = ctaState({
      ordersAvailable: true,
      connected: true,
      connecting: false,
      hasTokens: true,
      amount: { kind: "ok" },
      loading: false,
      error: null,
      offer,
      quoteKey: "k1",
      funds: null,
      tick: null,
      ordering: false,
      now: (offer?.expiresAt ?? 0) - 10_000,
    });

    const html = markup(
      <BuyBox
        token={SOL}
        counterToken={USDC}
        counterOptions={REVIEWED_TOKENS.filter((t) => t.mint !== SOL.mint)}
        side="buy"
        inputs={{ sell: USDC, buy: SOL, amount: "100", slippageBps: DEFAULT_SLIPPAGE_BPS }}
        offer={offer}
        rankedBy="net"
        loading={false}
        locked={false}
        quoteKey="k1"
        meta={meta}
        balances={SAMPLE_BALANCES}
        connected={true}
        marketByMint={SAMPLE_MARKET}
        tick={null}
        cta={cta}
        pickerOpen={false}
        wallets={[]}
        walletConnecting={null}
        walletError={null}
        onSideChange={() => {}}
        onCounterPick={() => {}}
        onAmountChange={() => {}}
        onSlippageChange={() => {}}
        onTickChange={() => {}}
        onAction={() => {}}
        onWalletPick={() => {}}
        onWalletCancel={() => {}}
        onTouch={() => {}}
      />,
    );

    expect(html).toContain(">Spot<");
    expect(html).toContain(">Buy/Long<");
    expect(html).toContain(">Sell/Short<");
    expect(html).toContain(">1x<");
    expect(html).toContain("≈ $100.00");
    expect(html).toContain("1,250.5 USDC available");
    expect(html).toContain(">25%<");
    expect(html).toContain(">50%<");
    expect(html).toContain(">75%<");
    expect(html).toContain(">Max<");
    expect(html).toContain("You get");
    expect(html).toContain("Minimum received");
    expect(html).toContain("Max slippage");
    expect(html).toContain("Best provider");
    expect(html).toContain("View profile ↗");
    expect(html).toContain(">Swap<");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders Sell side with receive picker and fails closed on missing USD price", () => {
    const html = markup(
      <BuyBox
        token={JUP}
        counterToken={USDC}
        counterOptions={REVIEWED_TOKENS.filter((t) => t.mint !== JUP.mint)}
        side="sell"
        inputs={{ sell: JUP, buy: USDC, amount: "10", slippageBps: DEFAULT_SLIPPAGE_BPS }}
        offer={null}
        rankedBy="net"
        loading={false}
        locked={false}
        quoteKey={null}
        meta={null}
        balances={null}
        connected={false}
        marketByMint={new Map()}
        tick={null}
        cta={{ label: "Connect", enabled: true, reason: null, action: "connect" }}
        pickerOpen={false}
        wallets={[]}
        walletConnecting={null}
        walletError={null}
        onSideChange={() => {}}
        onCounterPick={() => {}}
        onAmountChange={() => {}}
        onSlippageChange={() => {}}
        onTickChange={() => {}}
        onAction={() => {}}
        onWalletPick={() => {}}
        onWalletCancel={() => {}}
        onTouch={() => {}}
      />,
    );

    expect(html).toContain('aria-label="Receive: USDC"');
    expect(html).toContain(">—<");
    expect(html).not.toContain("$0.00");
    expect(html).toContain(">Connect<");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("ProductTabs and TokenRail", () => {
  it("renders About active by default alongside Pools, Trades, Safety checks, and My orders", () => {
    const html = markup(
      <ProductTabs
        about={<TokenAboutPanel token={SOL} />}
        pools={<p>Pools list</p>}
        trades={<p>Trades list</p>}
        safety={<TokenSafetyPanel token={SOL} />}
        orders={<p>My orders list</p>}
      />,
    );
    expect(html).toContain('id="pd-tab-about"');
    expect(html).toContain('aria-selected="true"');
    for (const label of ["About", "Pools", "Trades", "Safety checks", "My orders"]) {
      expect(html).toContain(`>${label}<`);
    }
    expect(html).toContain("Market data");
    expect(html).toContain("Token details");
    expect(html).toContain("Safety &amp; execution checks");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders all 67 reviewed tokens in Related tokens rail with collapsible search, 8 canonical category chips, and active state", () => {
    const html = markup(
      <TokenRail tokens={REVIEWED_TOKENS} currentMint={SOL.mint} marketByMint={SAMPLE_MARKET} />,
    );
    expect(html).toContain("Related tokens");
    expect(html).toContain('aria-label="Search tokens"');
    const orderedLabels = [
      "All",
      "Token",
      "Stablecoin",
      "Wrapped",
      "LST",
      "Meme",
      "Stock",
      "Fund",
      "Commodity",
    ];
    let lastPos = -1;
    for (const label of orderedLabels) {
      const pos = html.indexOf(`>${label}</button>`);
      expect(pos, label).toBeGreaterThan(lastPos);
      lastPos = pos;
    }
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("$162.45");
    for (const token of REVIEWED_TOKENS) {
      expect(html).toContain(`/t/${token.symbol}`);
    }
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("TokenProduct and /t/[symbol] page", () => {
  it("renders unified top card, visible Available offers, ProductTabs, Spot/Perp BuyBox, and Related tokens without right-rail clutter", async () => {
    const node = await TokenPage({ params: Promise.resolve({ symbol: "SOL" }) });
    const html = markup(<ApiProvider>{node}</ApiProvider>);
    expect(html).toContain("Solana");
    expect(html).toContain("/brand/verified-badge.png");
    expect(html).toContain('id="verified-token-tip"');
    expect(html).toContain(`Copy address ${SOL.mint}`);
    expect(html).toContain("Explorer");
    expect(html).toContain("CoinGecko");
    expect(html).toContain("1D change");
    expect(html).toContain("Market cap");
    expect(html).toContain("Volume 24H");
    expect(html).toContain("24H range");
    expect(html).toContain("Available offers (0)");
    for (const filter of ["All", "DEXs", "Intent network", "Market maker", "Protocol"]) {
      expect(html).toContain(`>${filter}</button>`);
    }
    for (const tab of ["About", "Pools", "Trades", "Safety checks", "My orders"]) {
      expect(html).toContain(`>${tab}<`);
    }
    expect(html).toContain("Market data");
    expect(html).toContain("Execution depth");
    expect(html).toContain("Token details");
    expect(html).toContain("Safety &amp; execution checks");
    expect(html).not.toContain("Loading SOL holder distribution");
    expect(html).toContain(">Spot<");
    expect(html).toContain(">Buy/Long<");
    expect(html).toContain(">Sell/Short<");
    expect(html).toContain("Related tokens");
    expect(html).not.toContain("Price alert");
    expect(html).not.toContain("Buy the Token bundle");
    expect(html).not.toContain("Terms of Use");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders TokenProduct for stablecoins and Token-2022 tokens cleanly", () => {
    const usdcHtml = markup(
      <ApiProvider>
        <WalletProvider>
          <TokenProduct token={USDC} />
        </WalletProvider>
      </ApiProvider>,
    );
    expect(usdcHtml).toContain("USD Coin");
    expect(usdcHtml).toContain('aria-label="Pay with: SOL"');
    expect(usdcHtml).not.toMatch(/ style\s*=/);

    const pumpHtml = markup(
      <ApiProvider>
        <WalletProvider>
          <TokenProduct token={PUMP} />
        </WalletProvider>
      </ApiProvider>,
    );
    expect(pumpHtml).toContain("Pump.fun");
    expect(pumpHtml).toContain("Token-2022");
    expect(pumpHtml).not.toMatch(/ style\s*=/);
  });

  it("renders TokenSentimentCard fundamentals and supports arbitrary ecosystem tokens", () => {
    const ecoProfile: TokenProfileData = {
      tier: "ecosystem",
      mint: "LinkhB3afbBKb2EQQu7s7umdZceV3wcvAUJhQAfQ23L",
      symbol: "LINK",
      name: "Chainlink",
      decimals: null,
      program: null,
      logoUrl: "https://coin-images.coingecko.com/coins/images/877/large/Chainlink_Logo_500.png",
      coingeckoId: "chainlink",
      sentimentUpPct: 65.12,
      sentimentDownPct: 34.88,
      marketCapRank: 17,
      athUsd: 52.7,
      athChangePct: -86.45,
      athDate: "2021-05-09T16:13:57.000Z",
      atlUsd: 0.148,
      atlChangePct: 4717.2,
      circulatingSupply: 766_850_000,
      totalSupply: 1_000_000_000,
      maxSupply: 1_000_000_000,
      priceUsd: 7.14,
      change24hPct: -2.12,
      marketCapUsd: 5_474_000_000,
      fdvUsd: 7_138_000_000,
      volume24hUsd: 219_147_000,
      description: "Decentralized oracle network connecting smart contracts with real-world data.",
      links: {
        website: "https://chain.link",
        x: "https://x.com/chainlink",
        coingecko: "https://www.coingecko.com/en/coins/chainlink",
      },
      observedAt: 1_700_000_000_000 as UnixMs,
      source: "coingecko",
    };
    const ecoToken = profileToTokenInfo(ecoProfile);
    expect(ecoToken).not.toBeNull();
    expect(profileToTokenInfo({ ...ecoProfile, mint: "not-a-mint" })).toBeNull();
    expect(marketFromProfile(ecoProfile)?.priceUsd).toBe(7.14);

    const cardHtml = markup(
      <TokenSentimentCard token={ecoToken as TokenInfo} initialProfile={ecoProfile} />,
    );
    expect(cardHtml).toContain("Sentiment &amp; fundamentals");
    expect(cardHtml).toContain("Rank #17");
    expect(cardHtml).toContain("Bullish 65.1%");
    expect(cardHtml).toContain("Bearish 34.9%");
    expect(cardHtml).toContain("$52.70");
    expect(cardHtml).toContain("-86.5%");
    expect(cardHtml).toContain("May 9, 2021");
    expect(cardHtml).toContain("76.7% circulating");
    expect(cardHtml).toContain("766.85M");
    expect(cardHtml).toContain("1.00B");
    expect(cardHtml).toContain("https://chain.link");
    expect(cardHtml).toContain("https://x.com/chainlink");
    expect(cardHtml).not.toMatch(/ style\s*=/);

    const ecoHtml = markup(
      <ApiProvider>
        <WalletProvider>
          <TokenProduct token={ecoToken as TokenInfo} initialProfile={ecoProfile} />
        </WalletProvider>
      </ApiProvider>,
    );
    expect(ecoHtml).toContain("Chainlink");
    expect(ecoHtml).toContain(">Ecosystem<");
    expect(ecoHtml).not.toContain("/brand/verified-badge.png");
    expect(ecoHtml).toContain("$7.14");
    expect(ecoHtml).toContain("Solana ecosystem listing");
    expect(ecoHtml).not.toMatch(/ style\s*=/);
  });
});
