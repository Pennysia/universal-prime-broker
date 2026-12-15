import { META_EXAMPLE } from "@upb/core/contract/examples/meta";
import { QUOTE_BOOK_EXAMPLE } from "@upb/core/contract/examples/quote";
import type { TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import type { TokenMarketData } from "../../lib/market/catalog";
import type { LivePriceStreamSnapshot } from "../../lib/market/useLivePriceStream";
import { ctaState } from "../../lib/trade/cta";
import { DEFAULT_SLIPPAGE_BPS } from "../../lib/trade/store";
import { decodeBook, decodeMeta } from "../../lib/trade/testing";
import { markup } from "../../lib/ui/testing";
import { BuyBox } from "./BuyBox";
import {
  computeQuoteDrift,
  DEFAULT_DRIFT_THRESHOLD_BPS,
  extractPairRatio,
} from "./BuyBoxLiveBanner";

const SOL = REVIEWED_TOKENS.find((t) => t.symbol === "SOL") as TokenInfo;
const USDC = REVIEWED_TOKENS.find((t) => t.symbol === "USDC") as TokenInfo;

const SAMPLE_MARKET = new Map<string, TokenMarketData>([
  [
    SOL.mint,
    {
      mint: SOL.mint,
      priceUsd: 160.0,
      change1hPct: 0.4,
      change24hPct: 3.1,
      change7dPct: 8.2,
      marketCapUsd: 78_000_000_000,
      volume24hUsd: 3_100_000_000,
      high24hUsd: 165,
      low24hUsd: 155,
      sparkline7d: [155, 158, 160],
      observedAt: 1_700_000_000_000,
    },
  ],
  [
    USDC.mint,
    {
      mint: USDC.mint,
      priceUsd: 1.0,
      change1hPct: 0,
      change24hPct: 0,
      change7dPct: 0,
      marketCapUsd: 42_000_000_000,
      volume24hUsd: 5_000_000_000,
      high24hUsd: 1.001,
      low24hUsd: 0.999,
      sparkline7d: [1, 1, 1],
      observedAt: 1_700_000_000_000,
    },
  ],
]);

describe("computeQuoteDrift pure math", () => {
  it("fails closed on null, zero, or non-finite prices", () => {
    expect(extractPairRatio(null, 1)).toBeNull();
    expect(extractPairRatio(0, 1)).toBeNull();
    expect(extractPairRatio(160, 0)).toBeNull();
    expect(extractPairRatio(160, null)).toBe(160);
    expect(extractPairRatio(160, 2)).toBe(80);
    expect(computeQuoteDrift({ baselineRatio: null, liveRatio: 165 })).toBeNull();
    expect(computeQuoteDrift({ baselineRatio: 160, liveRatio: null })).toBeNull();
    expect(computeQuoteDrift({ baselineRatio: 0, liveRatio: 160 })).toBeNull();
  });

  it("triggers strictly above configured slippageBps and defaults to 50 bps", () => {
    // Exactly 50 bps move (0.50%): does not warn.
    expect(computeQuoteDrift({ baselineRatio: 100, liveRatio: 100.5 })).toBeNull();
    // 125 bps move (1.25%) with default 50 bps threshold: warns.
    const up = computeQuoteDrift({ baselineRatio: 160, liveRatio: 162 });
    expect(up).not.toBeNull();
    expect(up?.thresholdBps).toBe(DEFAULT_DRIFT_THRESHOLD_BPS);
    expect(up?.pctText).toBe("1.25");
    expect(up?.direction).toBe("up");
    // Respects higher slippageBps (e.g. 200 bps suppresses a 125 bps move).
    expect(computeQuoteDrift({ baselineRatio: 160, liveRatio: 162, slippageBps: 200 })).toBeNull();
    // Downward drift beyond tight 30 bps threshold warns.
    const down = computeQuoteDrift({ baselineRatio: 100, liveRatio: 99.5, slippageBps: 30 });
    expect(down?.direction).toBe("down");
    expect(down?.pctText).toBe("0.50");
  });
});

describe("BuyBox live SSE pulse and quote-drift banner", () => {
  const book = decodeBook(QUOTE_BOOK_EXAMPLE);
  const meta = decodeMeta(META_EXAMPLE);
  const offer = book.offers[0] ?? null;

  function renderBuyBox(
    liveStreamOverride: LivePriceStreamSnapshot | null,
    slippageBps = DEFAULT_SLIPPAGE_BPS,
  ) {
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
      now: (offer?.quotedAt ?? 0) + 1_000,
    });

    return markup(
      <BuyBox
        token={SOL}
        counterToken={USDC}
        counterOptions={[USDC]}
        side="buy"
        inputs={{ sell: USDC, buy: SOL, amount: "100", slippageBps }}
        offer={offer}
        rankedBy="net"
        loading={false}
        locked={false}
        quoteKey="k1"
        meta={meta}
        balances={null}
        connected
        marketByMint={SAMPLE_MARKET}
        tick={null}
        cta={cta}
        pickerOpen={false}
        wallets={[]}
        walletConnecting={null}
        walletError={null}
        liveStreamOverride={liveStreamOverride}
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
  }

  it("renders a live pulse indicator and inline quote-drift warning with Refresh when price drifts past slippage", () => {
    const drifted: LivePriceStreamSnapshot = {
      status: "live",
      ticks: {
        [SOL.mint]: {
          priceUsd: 162.4,
          observedAt: 1_700_000_010_000,
          reason: null,
          direction: "up",
        },
        [USDC.mint]: {
          priceUsd: 1.0,
          observedAt: 1_700_000_010_000,
          reason: null,
          direction: "flat",
        },
      },
      lastHeartbeatAt: 1_700_000_010_000,
      lastErrorReason: null,
    };
    const html = renderBuyBox(drifted, 50);
    expect(html).toContain("Live");
    expect(html).toContain("Market moved 1.50% since quote — refresh before signing");
    expect(html).toContain(">Refresh</button>");
    expect(html).not.toMatch(/ style\s*=/);

    // Within 200 bps slippage: shows Live indicator, hides drift banner.
    const withinSlippage = renderBuyBox(drifted, 200);
    expect(withinSlippage).toContain("Live");
    expect(withinSlippage).not.toContain("Market moved");
  });

  it("fails closed on stale/disconnected SSE ticks and suppresses drift warnings", () => {
    const stale: LivePriceStreamSnapshot = {
      status: "stale",
      ticks: {
        [SOL.mint]: {
          priceUsd: null,
          observedAt: null,
          reason: "stream_disconnected",
          direction: "flat",
        },
      },
      lastHeartbeatAt: null,
      lastErrorReason: "stream_disconnected",
    };
    const html = renderBuyBox(stale, 50);
    expect(html).toContain("Reconnecting…");
    expect(html).not.toContain("Market moved");
    expect(html).not.toMatch(/ style\s*=/);

    const upstreamErr: LivePriceStreamSnapshot = {
      status: "stale",
      ticks: {
        [SOL.mint]: {
          priceUsd: null,
          observedAt: null,
          reason: "upstream_unavailable",
          direction: "flat",
        },
      },
      lastHeartbeatAt: null,
      lastErrorReason: "upstream_unavailable",
    };
    expect(renderBuyBox(upstreamErr, 50)).toContain("Price stale");
  });
});
