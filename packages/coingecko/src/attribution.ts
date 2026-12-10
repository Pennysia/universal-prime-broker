/**
 * Attribution (design 4.5), worded and linked as CoinGecko's attribution guide asks, placed
 * next to the data it credits: one line per place, chosen by the plan and by the sources of
 * the values actually on screen. Never wording that implies endorsement.
 * Guide: https://brand.coingecko.com/resources/attribution-guide (read 2026-12-10).
 */
import { isAddress } from "@upb/core/model/amount";
import type { SourceId } from "@upb/core/model/observed";
import type { PlanId } from "@upb/core/model/report";
import type { Attribution } from "./types";

export const LINKS = {
  coingecko: "https://www.coingecko.com",
  coingeckoApi: "https://www.coingecko.com/en/api",
  coingeckoApiFooter: "https://www.coingecko.com/en/api/",
  geckoterminal: "https://www.geckoterminal.com",
} as const;

/** The exact lines; tests pin them. */
export const WORDING = {
  priceData: "Price data by CoinGecko",
  dataProvided: "Data provided by CoinGecko",
  onchainData: "On-chain data provided by GeckoTerminal",
  sourceGeckoTerminal: "Source: GeckoTerminal",
  poweredBy: "Powered by CoinGecko API",
} as const;

const paid = (plan: PlanId) => plan === "analyst";

/**
 * Lines for the values on screen: the trade screen credits each source it shows, the report
 * credits on-chain data, and the footer always credits the API.
 */
export function attributionFor(plan: PlanId, sources: readonly SourceId[]): Attribution[] {
  const out: Attribution[] = [];
  const has = (id: SourceId) => sources.includes(id);
  if (paid(plan)) {
    if (has("coingecko") || has("geckoterminal")) {
      out.push({ text: WORDING.dataProvided, href: LINKS.coingeckoApi, where: "trade" });
    }
    if (has("geckoterminal")) {
      out.push({ text: WORDING.dataProvided, href: LINKS.coingeckoApi, where: "report" });
    }
  } else {
    if (has("coingecko")) {
      out.push({ text: WORDING.priceData, href: LINKS.coingecko, where: "trade" });
    }
    if (has("geckoterminal")) {
      out.push({ text: WORDING.sourceGeckoTerminal, href: LINKS.geckoterminal, where: "trade" });
      out.push({ text: WORDING.onchainData, href: LINKS.geckoterminal, where: "report" });
    }
  }
  out.push({ text: WORDING.poweredBy, href: LINKS.coingeckoApiFooter, where: "footer" });
  return out;
}

/** The fill drawer's line: the GeckoTerminal page of the pool the reference came from. */
export function drawerAttribution(pool: string): Attribution {
  if (!isAddress(pool)) throw new RangeError("drawer: not a pool address");
  return {
    text: WORDING.sourceGeckoTerminal,
    href: `${LINKS.geckoterminal}/solana/pools/${pool}`,
    where: "drawer",
  };
}
