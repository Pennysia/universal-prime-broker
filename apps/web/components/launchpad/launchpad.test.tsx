import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import type { EventSourceLike, VisibilityTargetLike } from "../../lib/market/useLivePriceStream";
import type { LaunchpadToken, NewTokensResponse } from "../markets/types";
import { GtScorePillarsBar } from "./GtScorePillarsBar";
import { LaunchpadResearchDrawer } from "./LaunchpadResearchDrawer";
import {
  buildGtScorePillars,
  formatImpactBps,
  mergeNewTokens,
  parseGraduationPayload,
} from "./launchpad-model";
import type { ExecutableQuoteProbe } from "./launchpad-types";
import { NewTokensSniperScreen } from "./NewTokensSniperScreen";
import { createNewTokensStreamController } from "./useNewTokensStream";

const MINT_A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const POOL_A = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";

const SAMPLE_TOKEN: LaunchpadToken = {
  mint: MINT_A,
  symbol: "SAFE",
  name: "Safe Launch",
  poolAddress: POOL_A,
  dex: "pumpswap",
  program: "spl-token",
  priceUsd: "0.0145",
  liquidityUsd: 82_000,
  volume24hUsd: 310_000,
  fdvUsd: 1_200_000,
  holders: 1_840,
  top10HoldersPct: 24.5,
  mintAuthority: null,
  freezeAuthority: null,
  extensions: null,
  advisoryStatus: "none",
  createdAt: 1_796_999_400_000,
  observedAt: 1_797_000_000_000,
  fetchedAt: 1_797_000_000_000,
  source: { id: "coingecko", endpoint: "CG solana/new_pools" },
  gates: { passed: true, grade: "pass", flags: [], reasons: [] },
};

const SAMPLE_FEED: NewTokensResponse = {
  tokens: [SAMPLE_TOKEN],
  total: 1,
  filter: "all",
  observedAt: 1_797_000_000_000,
  source: { id: "coingecko", endpoint: "CG solana/new_pools" },
};

const SAMPLE_PROBE_OK: ExecutableQuoteProbe = {
  executable: true,
  sizeUsd: 100,
  quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  amountInRaw: "100000000",
  outRaw: "6890000000",
  winningVenue: "raydium",
  routeHops: 1,
  impactBps: 28,
  providersTried: 3,
  providersQuoted: 2,
  reason: null,
  observedAt: 1_797_000_000_000,
};

const SAMPLE_PROBE_FAIL: ExecutableQuoteProbe = {
  executable: false,
  sizeUsd: 100,
  quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  amountInRaw: "100000000",
  outRaw: null,
  winningVenue: null,
  routeHops: null,
  impactBps: null,
  providersTried: 2,
  providersQuoted: 0,
  reason: "no_route",
  observedAt: 1_797_000_000_000,
};

const SAMPLE_INTEL: TokenIntelPayload = {
  mint: MINT_A,
  reviewedSymbol: null,
  info: {
    mint: MINT_A,
    name: "Safe Launch",
    symbol: "SAFE",
    decimals: 6,
    coingeckoCoinId: null,
    gtScore: 81,
    gtScoreDetails: { pool: 86, transaction: 78, creation: 92, info: 64, holders: null },
    mintAuthority: "no",
    freezeAuthority: "no",
    isHoneypot: "no",
    holdersCount: 1_840,
    holderDistribution: { top10Pct: 24.5, next10Pct: 12, next20Pct: 14, restPct: 49.5 },
    imageUrl: null,
    websites: [],
    twitterHandle: null,
    telegramHandle: null,
    discordUrl: null,
    description: null,
    observedAt: 1_797_000_000_000,
  },
  top10Pct: 24.5,
  top20Pct: 36.5,
  topPoolReserveUsd: 82_000,
  poolCount: 2,
  alerts: [],
  riskLevel: "low",
  topTraders: [
    {
      address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
      label: "Early Sniper",
      realizedPnlUsd: 14_200,
      unrealizedPnlUsd: 3_800,
      avgBuyPriceUsd: 0.0042,
      avgSellPriceUsd: 0.013,
      totalBuyUsd: 5_000,
      totalSellUsd: 19_200,
      totalBuyCount: 3,
      totalSellCount: 2,
      explorerUrl: null,
    },
  ],
  topTradersReason: null,
  smartMoneyAvgEntryUsd: null,
  holdersChart: null,
  holdersChartReason: null,
  observedAt: 1_797_000_000_000,
  reason: null,
};

class FakeEventSource implements EventSourceLike {
  readyState = 1;
  closed = false;
  readonly url: string;
  private readonly listeners = new Map<string, Set<(e: MessageEvent<string> | Event) => void>>();

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, fn: (e: MessageEvent<string> | Event) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, fn: (e: MessageEvent<string> | Event) => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  emit(type: string, data: string): void {
    const ev = { data } as MessageEvent<string>;
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }

  emitError(closed = false): void {
    if (closed) this.readyState = 2;
    for (const fn of this.listeners.get("error") ?? []) fn(new Event("error"));
  }

  close(): void {
    this.closed = true;
    this.readyState = 2;
  }
}

describe("launchpad sniper screen & research drawer", () => {
  it("renders Live WS and Polling pulse badges cleanly on NewTokensSniperScreen", () => {
    const wsHtml = renderToStaticMarkup(
      <NewTokensSniperScreen
        initialData={SAMPLE_FEED}
        streamOverride={{
          status: "live",
          transport: "ws",
          items: [],
          lastEventAt: 1_797_000_000_000,
        }}
      />,
    );
    expect(wsHtml).toContain("Live WS");
    expect(wsHtml).toContain("SAFE");
    expect(wsHtml).toContain("Inspect &amp; $100 quote");
    expect(wsHtml).toContain("CoinGecko &amp; GeckoTerminal API");

    const pollHtml = renderToStaticMarkup(
      <NewTokensSniperScreen
        initialData={SAMPLE_FEED}
        streamOverride={{ status: "live", transport: "polling", items: [], lastEventAt: null }}
      />,
    );
    expect(pollHtml).toContain("Polling");
  });

  it("renders $100 executable quote, 5-pillar SVG GT Score, and early top traders in LaunchpadResearchDrawer", () => {
    const okHtml = renderToStaticMarkup(
      <LaunchpadResearchDrawer
        token={SAMPLE_TOKEN}
        onClose={() => undefined}
        initialProbe={SAMPLE_PROBE_OK}
        initialIntel={SAMPLE_INTEL}
      />,
    );
    expect(okHtml).toContain("Executable ($100 quote)");
    expect(okHtml).toContain("Executable");
    expect(okHtml).toContain("Raydium");
    expect(okHtml).toContain("+28 bps");
    expect(okHtml).toContain("2/3");
    expect(okHtml).toContain("5-Pillar GT Score");
    expect(okHtml).toContain("81/100");
    expect(okHtml).toContain("Transactions");
    expect(okHtml).toContain("Early Top Traders");
    expect(okHtml).toContain("Early Sniper");
    expect(okHtml).toContain("+$18.0K");
    expect(okHtml).not.toContain(["sty", "le="].join(""));

    // Fail-closed unquoted probe + Analyst-tier fallback for top traders.
    const failHtml = renderToStaticMarkup(
      <LaunchpadResearchDrawer
        token={SAMPLE_TOKEN}
        onClose={() => undefined}
        initialProbe={SAMPLE_PROBE_FAIL}
        initialIntel={{ ...SAMPLE_INTEL, topTraders: null, topTradersReason: "plan_error" }}
      />,
    );
    expect(failHtml).toContain("Unquoted");
    expect(failHtml).toContain("No direct Solana venue returned a $100 USDC route");
    expect(failHtml).toContain(
      "CoinGecko Analyst tier required for early top-trader intelligence.",
    );
  });

  it("fails closed on missing GT Score pillars with em-dash (never 0)", () => {
    const html = renderToStaticMarkup(<GtScorePillarsBar gtScore={null} details={null} />);
    expect(html).toContain("—");
    const pillars = buildGtScorePillars({
      pool: 88,
      transaction: null,
      creation: 52,
      info: 30,
      holders: null,
    });
    expect(pillars.map((p) => [p.key, p.score, p.tone])).toEqual([
      ["pool", 88, "strong"],
      ["transaction", null, "missing"],
      ["creation", 52, "moderate"],
      ["info", 30, "weak"],
      ["holders", null, "missing"],
    ]);
    expect(formatImpactBps(null)).toBe("—");
    expect(formatImpactBps(0)).toBe("< 1 bps");
    expect(formatImpactBps(45)).toBe("+45 bps");
  });

  it("streams G4 graduations, deduplicates tokens, and pauses when tab is hidden", () => {
    const opened: FakeEventSource[] = [];
    const visListeners = new Set<() => void>();
    let visState: DocumentVisibilityState = "visible";
    const vis: VisibilityTargetLike = {
      get visibilityState() {
        return visState;
      },
      addEventListener: (_t, fn) => visListeners.add(fn),
      removeEventListener: (_t, fn) => visListeners.delete(fn),
    };

    const arrived: string[] = [];
    const ctrl = createNewTokensStreamController({
      createEventSource: (url) => {
        const es = new FakeEventSource(url);
        opened.push(es);
        return es;
      },
      visibilityTarget: vis,
      onItem: (item) => arrived.push(item.token.symbol),
    });

    ctrl.start();
    expect(opened).toHaveLength(1);
    expect(ctrl.getSnapshot().status).toBe("connecting");

    opened[0]?.emit(
      "snapshot",
      JSON.stringify({ transport: "ws", items: [], observedAt: 1_797_000_000_000 }),
    );
    expect(ctrl.getSnapshot()).toMatchObject({ status: "live", transport: "ws" });

    const gradPayload = JSON.stringify({
      transport: "ws",
      observedAt: 1_797_000_005_000,
      item: {
        id: `launchpad_graduated:${MINT_B}:1797000005000`,
        eventType: "launchpad_graduated",
        token: { ...SAMPLE_TOKEN, mint: MINT_B, symbol: "GRAD" },
        launchpadPoolAddress: null,
        ts: 1_797_000_005_000,
      },
    });
    expect(parseGraduationPayload(gradPayload)?.item.token.symbol).toBe("GRAD");
    opened[0]?.emit("graduation", gradPayload);
    expect(arrived).toEqual(["GRAD"]);
    expect(ctrl.getSnapshot().items).toHaveLength(1);

    // Deduplicated prepend preserves order without duplicates.
    const merged = mergeNewTokens(
      [SAMPLE_TOKEN],
      [{ ...SAMPLE_TOKEN, mint: MINT_B, symbol: "GRAD" }],
    );
    expect(merged.map((t) => t.symbol)).toEqual(["GRAD", "SAFE"]);

    // Hidden tab closes SSE cleanly; returning visible reopens.
    visState = "hidden";
    for (const fn of visListeners) fn();
    expect(opened[0]?.closed).toBe(true);
    expect(ctrl.getSnapshot().status).toBe("stale");

    visState = "visible";
    for (const fn of visListeners) fn();
    expect(opened).toHaveLength(2);

    ctrl.stop();
    expect(opened[1]?.closed).toBe(true);
  });
});
