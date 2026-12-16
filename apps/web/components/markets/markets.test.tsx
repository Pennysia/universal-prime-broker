import { describe, expect, it } from "vitest";
import NewTokensPage, { metadata as newTokensMetadata } from "../../app/new-tokens/page";
import PerpsPage, { metadata as perpsMetadata } from "../../app/perps/page";
import { markup, structure } from "../../lib/ui/testing";
import { LeverageControl } from "./LeverageControl";
import {
  buildSafetyGateChecks,
  formatCompactDecimalUsd,
  formatDecimalUsd,
  formatFundingBps,
  parsePerpsPreviewError,
} from "./markets-model";
import { NewTokensScreen } from "./NewTokensScreen";
import { PerpsScreen } from "./PerpsScreen";
import { SafetyGateBadge } from "./SafetyGateBadge";
import type {
  LaunchpadToken,
  NewTokensResponse,
  PerpsMarketsResponse,
  PerpsOrderbookResponse,
  PerpsPreviewError,
  PerpsPreviewResponse,
} from "./types";

const NOOP = () => undefined;

const SOL_MINT = "So11111111111111111111111111111111111111112";
const POOL_ADDR_A = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
const MINT_B = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const POOL_ADDR_B = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const MINT_C = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const POOL_ADDR_C = "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm";

const SAMPLE_MARKETS: PerpsMarketsResponse = {
  observedAt: 1_760_000_000_000,
  venues: [
    { venue: "pacifica", ok: true, count: 2 },
    { venue: "phoenix", ok: true, count: 1 },
    { venue: "jupiter_perps", ok: true, count: 1 },
  ],
  marketsBySymbol: {
    SOL: [
      {
        symbol: "SOL",
        venue: "pacifica",
        markPriceUsd: "185.42",
        indexPriceUsd: "185.38",
        fundingRateHourlyBps: 0.14,
        openInterestUsd: "12450000",
        maxLeverage: 20,
        minNotionalUsd: "10",
        takerFeeBps: 4.5,
        maintenanceMarginBps: 250,
        observedAt: 1_760_000_000_000,
        source: { venue: "pacifica", endpoint: "pacifica/markets" },
      },
      {
        symbol: "SOL",
        venue: "phoenix",
        markPriceUsd: "185.50",
        indexPriceUsd: "185.40",
        fundingRateHourlyBps: -0.08,
        openInterestUsd: null,
        maxLeverage: 10,
        minNotionalUsd: "25",
        takerFeeBps: 5,
        maintenanceMarginBps: 500,
        observedAt: 1_760_000_000_000,
        source: { venue: "phoenix", endpoint: "phoenix/markets" },
      },
      {
        symbol: "SOL",
        venue: "jupiter_perps",
        markPriceUsd: "185.46",
        indexPriceUsd: "185.39",
        fundingRateHourlyBps: null,
        openInterestUsd: "48200000",
        maxLeverage: 50,
        minNotionalUsd: "10",
        takerFeeBps: 6,
        maintenanceMarginBps: 100,
        observedAt: 1_760_000_000_000,
        source: { venue: "jupiter_perps", endpoint: "jupiter/perps" },
      },
    ],
    BTC: [
      {
        symbol: "BTC",
        venue: "pacifica",
        markPriceUsd: "96420.15",
        indexPriceUsd: "96410.00",
        fundingRateHourlyBps: 0.05,
        openInterestUsd: "84100000",
        maxLeverage: 20,
        minNotionalUsd: "20",
        takerFeeBps: 4.5,
        maintenanceMarginBps: 250,
        observedAt: 1_760_000_000_000,
        source: { venue: "pacifica", endpoint: "pacifica/markets" },
      },
    ],
  },
};

const SAMPLE_PREVIEW: PerpsPreviewResponse = {
  observedAt: 1_760_000_000_000,
  previews: [
    {
      venue: "pacifica",
      symbol: "SOL",
      side: "long",
      sizeUsd: "1250",
      collateralUsd: "250",
      leverage: 5,
      entryPriceUsd: "185.45",
      estLiquidationPriceUsd: "153.12",
      estFeeUsd: "0.5625",
      estimatedFeeUsd: "0.5625",
      priceImpactBps: 2,
      fundingRateHourlyBps: 0.14,
      fundingHourlyBps: 0.14,
      carry24hUsd: "0.42",
      allInCostBps: 6.5,
      savingsBpsVsNext: 3.5,
      observedAt: 1_760_000_000_000,
      source: { venue: "pacifica", endpoint: "pacifica/markets" },
    },
    {
      venue: "jupiter_perps",
      symbol: "SOL",
      side: "long",
      sizeUsd: "1250",
      collateralUsd: "250",
      leverage: 5,
      entryPriceUsd: "185.52",
      estLiquidationPriceUsd: "150.40",
      estFeeUsd: "0.75",
      priceImpactBps: 1,
      fundingRateHourlyBps: null,
      observedAt: 1_760_000_000_000,
      source: { venue: "jupiter_perps", endpoint: "jupiter/perps" },
    },
  ],
  refusals: [
    {
      venue: "phoenix",
      code: "fee_unknown",
      reason: "Venue taker fee is unavailable",
    },
  ],
};

const PASS_TOKEN: LaunchpadToken = {
  mint: SOL_MINT,
  symbol: "SAFE",
  name: "Safe Launch",
  poolAddress: POOL_ADDR_A,
  dex: "Raydium",
  program: "spl-token",
  priceUsd: "0.0425",
  liquidityUsd: 84_200,
  volume24hUsd: 312_000,
  fdvUsd: 1_400_000,
  top10HoldersPct: 22.4,
  mintAuthority: null,
  freezeAuthority: null,
  extensions: null,
  advisoryStatus: "none",
  createdAt: 1_760_000_000_000,
  observedAt: 1_760_000_000_000,
  fetchedAt: 1_760_000_000_000,
  source: { id: "geckoterminal", endpoint: "GT solana new_pools" },
  gates: { passed: true, grade: "pass", flags: [], reasons: [] },
};

const CAUTION_TOKEN: LaunchpadToken = {
  mint: MINT_B,
  symbol: "WARN",
  name: "Caution Coin",
  poolAddress: POOL_ADDR_B,
  dex: "Orca",
  program: "spl-token",
  priceUsd: "0.00123",
  liquidityUsd: 24_500,
  volume24hUsd: 18_400,
  fdvUsd: 240_000,
  top10HoldersPct: null,
  mintAuthority: null,
  freezeAuthority: null,
  extensions: null,
  advisoryStatus: null,
  createdAt: 1_760_000_000_000,
  observedAt: 1_760_000_000_000,
  fetchedAt: 1_760_000_000_000,
  source: { id: "geckoterminal", endpoint: "GT solana new_pools" },
  gates: {
    passed: false,
    grade: "caution",
    flags: ["holder_concentration_unknown"],
    reasons: ["Top-10 holder concentration is unknown"],
  },
};

const REJECT_TOKEN: LaunchpadToken = {
  mint: MINT_C,
  symbol: "RUGX",
  name: "Risky Hook",
  poolAddress: POOL_ADDR_C,
  dex: "PumpSwap",
  program: "token-2022",
  priceUsd: "0.00001234",
  liquidityUsd: 3_200,
  volume24hUsd: 9_100,
  fdvUsd: 50_000,
  top10HoldersPct: 78.5,
  mintAuthority: "Auth111111111111111111111111111111111111111",
  freezeAuthority: "Auth111111111111111111111111111111111111111",
  extensions: {
    transferHook: true,
    permanentDelegate: true,
    pausable: false,
    transferFeeBps: 750,
  },
  advisoryStatus: "blocked",
  createdAt: 1_760_000_000_000,
  observedAt: 1_760_000_000_000,
  fetchedAt: 1_760_000_000_000,
  source: { id: "geckoterminal", endpoint: "GT solana new_pools" },
  gates: {
    passed: false,
    grade: "reject",
    flags: [
      "mint_authority_active",
      "freeze_authority_active",
      "token2022_transfer_hook",
      "token2022_permanent_delegate",
      "token2022_high_transfer_fee",
      "low_liquidity",
      "high_holder_concentration",
    ],
    reasons: [
      "Mint authority is not revoked",
      "Token-2022 TransferHook extension is enabled",
      "Liquidity $3200 is below $10000 minimum",
    ],
  },
};

const SAMPLE_NEW_TOKENS: NewTokensResponse = {
  tokens: [PASS_TOKEN, CAUTION_TOKEN, REJECT_TOKEN],
  total: 3,
  filter: "all",
  observedAt: 1_760_000_000_000,
  source: { id: "geckoterminal", endpoint: "GT solana new_pools" },
};

describe("markets-model pure formatters and error parsing", () => {
  it("formats decimal USD strings, compact USD strings, and funding rates without floats", () => {
    expect(formatDecimalUsd("185.42")).toBe("$185.42");
    expect(formatDecimalUsd("0.00001234")).toBe("$0.0₄123");
    expect(formatDecimalUsd(null)).toBe("—");
    expect(formatCompactDecimalUsd("12450000")).toBe("$12.5M");
    expect(formatCompactDecimalUsd("84100000000")).toBe("$84.1B");
    expect(formatCompactDecimalUsd(null)).toBe("—");
    expect(formatFundingBps(0.14)).toBe("+0.14 bps/h");
    expect(formatFundingBps(-0.08)).toBe("−0.08 bps/h");
    expect(formatFundingBps(null)).toBe("—");
  });

  it("maps disabled perps and guardrail refusals to explicit user messages", () => {
    const disabled = parsePerpsPreviewError(503, {
      error: { code: "unavailable", message: "Unavailable", detail: { reason: "perps_disabled" } },
    });
    expect(disabled.kind).toBe("disabled");
    expect(disabled.message).toContain("PERPS_ENABLED");

    const refused = parsePerpsPreviewError(422, {
      error: {
        code: "policy_refused",
        message: "Refused",
        detail: {
          code: "leverage_exceeds_config",
          reason: "Requested leverage 20x exceeds configured 10x cap",
        },
      },
    });
    expect(refused.kind).toBe("guardrail");
    expect(refused.message).toContain("exceeds configured 10x cap");
  });

  it("builds all 5 safety gate breakdown checks cleanly", () => {
    const checks = buildSafetyGateChecks(REJECT_TOKEN);
    expect(checks.map((c) => c.label)).toEqual([
      "Mint authority",
      "Freeze authority",
      "Token-2022 extensions",
      "Liquidity threshold",
      "Top-10 concentration",
    ]);
    expect(checks.every((c) => c.status === "reject")).toBe(true);
  });
});

describe("LeverageControl", () => {
  it("renders accessible venue-driven radiogroup presets for both low and high caps", () => {
    const html10 = structure(<LeverageControl value={5} onChange={NOOP} maxLeverage={10} />);
    expect(html10).toContain('role="radiogroup"');
    expect(html10).toContain('aria-label="Leverage"');
    expect(html10).toContain('type="radio"');
    expect(html10).toContain('value="1.5"');
    expect(html10).toContain('value="2"');
    expect(html10).toContain('checked="" value="5"');
    expect(html10).toContain('value="10"');
    expect(html10).not.toContain('value="20"');
    expect(html10).not.toMatch(/ style\s*=/);

    const html250 = structure(<LeverageControl value={50} onChange={NOOP} maxLeverage={250} />);
    expect(html250).toContain('checked="" value="50"');
    expect(html250).toContain('value="100"');
    expect(html250).toContain("<span>100x</span>");
  });
});

const SAMPLE_ORDERBOOK: PerpsOrderbookResponse = {
  symbol: "SOL",
  mode: "l2",
  venue: "pacifica+phoenix",
  venues: ["pacifica", "phoenix"],
  bids: [
    { price: 185.4, size: 120.5, total: 120.5 },
    { price: 185.35, size: 80.0, total: 200.5 },
  ],
  asks: [
    { price: 185.45, size: 95.0, total: 95.0 },
    { price: 185.5, size: 150.0, total: 245.0 },
  ],
  midPrice: 185.425,
  spreadBps: 2.7,
  observedAt: 1_760_000_000_000,
  source: "pacifica+phoenix",
  reason: null,
};

describe("PerpsScreen and /perps page", () => {
  it("renders populated cross-venue markets, L2 orderbook, and ranked previews with zero inline styles", () => {
    const html = markup(
      <PerpsScreen
        initialMarkets={SAMPLE_MARKETS}
        initialPreview={SAMPLE_PREVIEW}
        initialOrderbook={SAMPLE_ORDERBOOK}
      />,
    );
    expect(html).toContain("<h1>Perps Analytics</h1>");
    expect(html).toContain("SOL-PERP");
    expect(html).toContain("BTC-PERP");
    expect(html).toContain("Pacifica");
    expect(html).toContain("Phoenix Perps");
    expect(html).toContain("Jupiter Perps");
    expect(html).toContain("$185.42");
    expect(html).toContain("+0.14 bps/h");
    expect(html).toContain("$12.5M");
    expect(html).toContain("#1 Best entry");
    expect(html).toContain("Best · saves 3.5 bps");
    expect(html).toContain("+$0.42");
    expect(html).toContain('href="/t/SOL?leverage=5"');
    expect(html).toContain("Trade on /t/SOL →");
    expect(html).toContain("SOL-PERP Orderbook");
    expect(html).toContain("Pacifica + Phoenix Perps L2");
    expect(html).toContain("Spread 2.70 bps");
    expect(html).toContain("$1,250.00");
    expect(html).toContain("$153.12");
    expect(html).toContain("Venue taker fee is unavailable");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders PERPS_ENABLED disabled and guardrail error notices", () => {
    const disabledErr: PerpsPreviewError = {
      kind: "disabled",
      code: "perps_disabled",
      title: "Perpetuals previews are disabled",
      message: "PERPS_ENABLED is currently off on this server.",
    };
    const disabledHtml = markup(
      <PerpsScreen initialMarkets={SAMPLE_MARKETS} initialPreviewError={disabledErr} />,
    );
    expect(disabledHtml).toContain("Perpetuals previews are disabled");
    expect(disabledHtml).toContain("PERPS_ENABLED");
    expect(disabledHtml).not.toMatch(/ style\s*=/);

    const guardrailErr: PerpsPreviewError = {
      kind: "guardrail",
      code: "notional_exceeds_max",
      title: "Order blocked by guardrail",
      message: "Order notional $50000 exceeds $10000 cap",
    };
    const guardrailHtml = markup(
      <PerpsScreen initialMarkets={SAMPLE_MARKETS} initialPreviewError={guardrailErr} />,
    );
    expect(guardrailHtml).toContain("Order blocked by guardrail");
    expect(guardrailHtml).toContain("exceeds $10000 cap");
    expect(guardrailHtml).not.toMatch(/ style\s*=/);
  });

  it("renders empty and error market states and the /perps route page", () => {
    const emptyHtml = markup(
      <PerpsScreen
        initialMarkets={{ marketsBySymbol: {}, venues: [], observedAt: 1_760_000_000_000 }}
      />,
    );
    expect(emptyHtml).toContain("No live perps markets reported");

    const errorHtml = markup(
      <PerpsScreen initialMarketsError="All perps venues are temporarily unreachable." />,
    );
    expect(errorHtml).toContain("Perps markets unavailable");
    expect(errorHtml).toContain("Retry feed");

    const pageHtml = markup(<PerpsPage />);
    expect(pageHtml).toContain('<main id="main" tabindex="-1">');
    expect(pageHtml).toContain("<h1>Perps Analytics</h1>");
    expect(perpsMetadata.title).toContain("Perps Analytics");
    expect(pageHtml).not.toMatch(/ style\s*=/);
  });
});

describe("SafetyGateBadge", () => {
  it("renders Pass, Caution, and Reject tones and expandable 5-gate breakdown", () => {
    const passHtml = structure(<SafetyGateBadge token={PASS_TOKEN} />);
    expect(passHtml).toContain("Pass");
    expect(passHtml).toContain('aria-expanded="false"');

    const cautionHtml = structure(<SafetyGateBadge token={CAUTION_TOKEN} />);
    expect(cautionHtml).toContain("Caution");

    const expandedRejectHtml = structure(<SafetyGateBadge token={REJECT_TOKEN} defaultExpanded />);
    expect(expandedRejectHtml).toContain("Reject");
    expect(expandedRejectHtml).toContain('aria-expanded="true"');
    expect(expandedRejectHtml).toContain("Mint authority");
    expect(expandedRejectHtml).toContain("Freeze authority");
    expect(expandedRejectHtml).toContain("Token-2022 extensions");
    expect(expandedRejectHtml).toContain("TransferHook, PermanentDelegate, High transfer fee");
    expect(expandedRejectHtml).toContain("Liquidity threshold");
    expect(expandedRejectHtml).toContain("Top-10 concentration");
    expect(expandedRejectHtml).not.toMatch(/ style\s*=/);
  });
});

describe("NewTokensScreen and /new-tokens page", () => {
  it("renders populated launchpad tokens with DEX, metrics, safety gates, reasons, and links", () => {
    const html = markup(<NewTokensScreen initialData={SAMPLE_NEW_TOKENS} expandFirstGate />);
    expect(html).toContain("<h1>New tokens</h1>");
    expect(html).toContain("All tokens");
    expect(html).toContain("Passed safety gates");
    expect(html).toContain("SAFE");
    expect(html).toContain("Raydium");
    expect(html).toContain("$84.2K");
    expect(html).toContain("$312K");
    expect(html).toContain("Mint authority is not revoked");
    expect(html).toContain("Top-10 holder concentration is unknown");
    expect(html).toContain(`https://solscan.io/token/${SOL_MINT}`);
    expect(html).toContain(`https://www.geckoterminal.com/solana/pools/${POOL_ADDR_A}`);
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders empty passed filter, feed error state, and the /new-tokens route page", () => {
    const emptyPassedHtml = markup(
      <NewTokensScreen
        initialFilter="passed"
        initialData={{
          tokens: [],
          total: 0,
          filter: "passed",
          observedAt: 1_760_000_000_000,
          source: { id: "geckoterminal", endpoint: "GT solana new_pools" },
        }}
      />,
    );
    expect(emptyPassedHtml).toContain("No new tokens currently pass every safety gate");
    expect(emptyPassedHtml).toContain("View all tokens");

    const errorHtml = markup(<NewTokensScreen initialError="Rate limit reached." />);
    expect(errorHtml).toContain("Scanner feed unavailable");
    expect(errorHtml).toContain("Rate limit reached.");

    const pageHtml = markup(<NewTokensPage />);
    expect(pageHtml).toContain('<main id="main" tabindex="-1">');
    expect(pageHtml).toContain("<h1>New tokens</h1>");
    expect(newTokensMetadata.title).toContain("New tokens");
    expect(pageHtml).not.toMatch(/ style\s*=/);
  });
});
