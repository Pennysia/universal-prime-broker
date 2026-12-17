import { unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { TokenCard } from "../../components/home/TokenCard";
import { nextListSort, sortTokensByColumn, TokenList } from "../../components/home/TokenList";
import { FundingPopover, OpenInterestPopover } from "../../components/home/TokenPerpsPopovers";
import type { PerpsMarketItem, PerpsMarketsPayload } from "../../components/token/provider-groups";
import { enrichTokens } from "../market/catalog";
import { markup } from "../ui/testing";
import {
  attachPerpsToTokens,
  formatFundingApr,
  formatFundingHourlyPct,
  formatMaxLeverageBadge,
  summarizePerpsForSymbol,
} from "./token-perps";

function makeRow(
  overrides: Partial<PerpsMarketItem> & Pick<PerpsMarketItem, "symbol" | "venue">,
): PerpsMarketItem {
  return {
    markPriceUsd: "180.00",
    indexPriceUsd: "180.00",
    fundingRateHourlyBps: 0.1,
    openInterestUsd: "1000000",
    maxLeverage: 25,
    minNotionalUsd: "10",
    takerFeeBps: 4,
    maintenanceMarginBps: 250,
    observedAt: unixMs(1_760_000_000_000),
    ...overrides,
  };
}

const SAMPLE_PAYLOAD: PerpsMarketsPayload = {
  observedAt: unixMs(1_760_000_000_000),
  marketsBySymbol: {
    SOL: [
      makeRow({
        symbol: "SOL",
        venue: "hyperliquid",
        openInterestUsd: "200000000",
        fundingRateHourlyBps: 0.1,
        maxLeverage: 20,
      }),
      makeRow({
        symbol: "SOL",
        venue: "pacifica",
        openInterestUsd: "50000000",
        fundingRateHourlyBps: 0.2,
        maxLeverage: 20,
      }),
      makeRow({
        symbol: "SOL",
        venue: "jupiter_perps",
        openInterestUsd: "50000000",
        fundingRateHourlyBps: 0.9,
        maxLeverage: 250,
      }),
      makeRow({
        symbol: "SOL",
        venue: "aster",
        openInterestUsd: null,
        fundingRateHourlyBps: 0.5,
        maxLeverage: 20,
      }),
    ],
    KBONK: [
      makeRow({
        symbol: "KBONK",
        venue: "hyperliquid",
        openInterestUsd: "1500000",
        fundingRateHourlyBps: -0.6,
        maxLeverage: 10,
      }),
    ],
    BONK: [
      makeRow({
        symbol: "BONK",
        venue: "gmtrade",
        openInterestUsd: "100000",
        fundingRateHourlyBps: -1.0,
        maxLeverage: 100,
      }),
    ],
    BTC: [
      makeRow({
        symbol: "BTC",
        venue: "pacifica",
        openInterestUsd: null,
        fundingRateHourlyBps: 0.12,
        maxLeverage: 50,
      }),
      makeRow({
        symbol: "BTC",
        venue: "lighter",
        openInterestUsd: null,
        fundingRateHourlyBps: -0.08,
        maxLeverage: 50,
      }),
    ],
  },
};

describe("token-perps aggregation, formatting, and UI integration", () => {
  it("computes total OI, OI-weighted funding, max leverage, and alias merges fail-closed", () => {
    const sol = summarizePerpsForSymbol("SOL", SAMPLE_PAYLOAD.marketsBySymbol);
    expect(sol).not.toBeNull();
    expect(sol?.maxLeverage).toBe(250);
    expect(sol?.totalOpenInterestUsd).toBe(300_000_000);
    // OI-weighted over 2-sided venues only: (200M*0.1 + 50M*0.2) / 250M = 0.12 bps/h
    // (Jupiter Perps 1-sided borrow fee & Aster omitted OI do not skew 2-sided funding)
    expect(sol?.fundingRateHourlyBps).toBeCloseTo(0.12, 6);
    expect(sol?.fundingMethod).toBe("oi-weighted");
    expect(sol?.venues.map((v) => v.venue)).toEqual([
      "hyperliquid",
      "jupiter_perps",
      "pacifica",
      "aster",
    ]);
    expect(sol?.venues.find((v) => v.venue === "jupiter_perps")?.isBorrowFee).toBe(true);

    // BONK merges KBONK + BONK venues
    const bonk = summarizePerpsForSymbol("BONK", SAMPLE_PAYLOAD.marketsBySymbol);
    expect(bonk?.maxLeverage).toBe(100);
    expect(bonk?.totalOpenInterestUsd).toBe(1_600_000);
    expect(bonk?.venues.length).toBe(2);

    // cbBTC resolves to BTC and falls back to equal-weight venue average when all OI is null
    const cbbtc = summarizePerpsForSymbol("cbBTC", SAMPLE_PAYLOAD.marketsBySymbol);
    expect(cbbtc?.totalOpenInterestUsd).toBeNull();
    expect(cbbtc?.fundingRateHourlyBps).toBeCloseTo(0.02, 6);
    expect(cbbtc?.fundingMethod).toBe("venue-average");
    expect(cbbtc?.maxLeverage).toBe(50);

    // Unknown spot-only token fails closed to null
    expect(summarizePerpsForSymbol("USDC", SAMPLE_PAYLOAD.marketsBySymbol)).toBeNull();

    expect(formatFundingHourlyPct(0.12)).toBe("+0.0012%");
    expect(formatFundingHourlyPct(-0.625)).toBe("−0.0063%");
    expect(formatFundingHourlyPct(null)).toBe("—");
    expect(formatFundingApr(0.12)).toBe("+10.5% APR");
    expect(formatMaxLeverageBadge(sol)).toBe("250x");
    expect(formatMaxLeverageBadge(null)).toBeNull();
  });

  it("renders leverage badge on TokenCard (full & compact search), TokenList OI/Funding columns, and hover popovers", () => {
    const base = enrichTokens(REVIEWED_TOKENS.slice(0, 6));
    const enriched = attachPerpsToTokens(base, SAMPLE_PAYLOAD);
    const sol = enriched.find((t) => t.symbol === "SOL");
    const usdc = enriched.find((t) => t.symbol === "USDC");
    expect(sol?.perps?.maxLeverage).toBe(250);
    expect(usdc?.perps).toBeUndefined();
    if (!sol) return;

    const cardHtml = markup(<TokenCard token={sol} />);
    const compactCardHtml = markup(<TokenCard token={sol} compact />);
    expect(cardHtml).toContain(">250x<");
    expect(compactCardHtml).toContain(">250x<");
    expect(cardHtml).not.toMatch(/ style\s*=/);

    const listHtml = markup(<TokenList tokens={enriched} onSort={() => {}} />);
    expect(listHtml).toContain(">M Cap<");
    expect(listHtml).toContain(">Vol.<");
    expect(listHtml).toContain(">Liquidity<");
    expect(listHtml).toContain(">OI<");
    expect(listHtml).toContain(">Funding<");
    expect(listHtml).toContain('aria-label="Sort by OI"');
    expect(listHtml).toContain('aria-label="Sort by Funding"');
    expect(listHtml.indexOf(">Vol.<")).toBeLessThan(listHtml.indexOf(">Liquidity<"));
    expect(listHtml.indexOf(">Liquidity<")).toBeLessThan(listHtml.indexOf(">OI<"));
    expect(listHtml).toContain(">250x<");
    expect(listHtml.indexOf(">250x<")).toBeLessThan(listHtml.indexOf('alt="Verified"'));
    expect(listHtml).toContain("$300M");
    expect(listHtml).toContain("+0.0012%");
    expect(listHtml).not.toMatch(/ style\s*=/);

    // Sorting by openInterest & funding puts SOL ahead of spot-only USDC
    const byOi = sortTokensByColumn(enriched, { key: "openInterest", dir: "desc" });
    expect(byOi[0]?.symbol).toBe("SOL");
    const byFunding = sortTokensByColumn(enriched, { key: "funding", dir: "desc" });
    expect(byFunding[0]?.symbol).toBe("SOL");

    // Token column sort toggles 1->N and N->1 (reversing order and displayed index numbers)
    expect(nextListSort(null, "rank")).toEqual({ key: "rank", dir: "desc" });
    expect(nextListSort({ key: "price", dir: "desc" }, "rank")).toEqual({
      key: "rank",
      dir: "asc",
    });
    expect(nextListSort({ key: "rank", dir: "asc" }, "rank")).toEqual({
      key: "rank",
      dir: "desc",
    });
    const rev = sortTokensByColumn(enriched, { key: "rank", dir: "desc" });
    expect(rev[0]?.symbol).toBe(enriched.at(-1)?.symbol);
    expect(rev.at(-1)?.symbol).toBe(enriched[0]?.symbol);
    const revHtml = markup(
      <TokenList tokens={rev} totalCount={enriched.length} sort={{ key: "rank", dir: "desc" }} />,
    );
    expect(revHtml).toContain(`>${enriched.length}.</span>${rev[0]?.symbol}`);

    // Hover popovers display per-venue OI & Funding breakdowns
    const oiPop = markup(<OpenInterestPopover token={sol} />);
    expect(oiPop).toContain("SOL-PERP Open Interest");
    expect(oiPop).toContain("$300M");
    expect(oiPop).toContain("Hyperliquid");
    expect(oiPop).toContain("Jupiter Perps");
    expect(oiPop).toContain("Up to 250x");

    const fundingPop = markup(<FundingPopover token={sol} />);
    expect(fundingPop).toContain("SOL-PERP Funding (1h)");
    expect(fundingPop).toContain("OI-weighted average");
    expect(fundingPop).toContain("+10.5% APR");
    expect(fundingPop).toContain("Hyperliquid");
    expect(fundingPop).toContain("Jupiter Perps");
    expect(fundingPop).toContain("Borrow");
  });
});
