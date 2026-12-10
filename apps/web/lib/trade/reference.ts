/**
 * The Shop reference line (design 4.5): CoinGecko's USD price for each mint with its age at
 * quote time, and the attribution for exactly the sources on screen. Meta words and links the
 * lines; the web picks the ones that credit the sources it shows. A GeckoTerminal fallback price
 * gets GeckoTerminal's line; on a plan whose one line covers both, that line.
 */
import type { AttributionLine } from "@upb/core/contract/meta";
import type { Price } from "@upb/core/model/amount";
import type { Observed, SourceId } from "@upb/core/model/observed";
import type { ShopReference } from "@upb/core/model/offer";

const GECKOTERMINAL_HOST = "www.geckoterminal.com";

function host(href: string): string | null {
  try {
    return new URL(href).hostname;
  } catch {
    return null;
  }
}

/** The sources of the reference prices on screen. */
export function referenceSources(reference: ShopReference): SourceId[] {
  const out: SourceId[] = [];
  for (const price of [reference.sell, reference.buy]) {
    if (price !== null && !out.includes(price.source.id)) out.push(price.source.id);
  }
  return out;
}

/** Meta's trade lines that credit `sources`; none before meta answers or with nothing shown. */
export function tradeAttribution(
  lines: readonly AttributionLine[] | null,
  sources: readonly SourceId[],
): AttributionLine[] {
  if (lines === null || sources.length === 0) return [];
  const trade = lines.filter((line) => line.where === "trade");
  const terminal = trade.filter((line) => host(line.href) === GECKOTERMINAL_HOST);
  const gecko = trade.filter((line) => !terminal.includes(line));
  const out: AttributionLine[] = [];
  const add = (picked: AttributionLine[]) => {
    for (const line of picked) if (!out.includes(line)) out.push(line);
  };
  if (sources.includes("coingecko")) add(gecko);
  if (sources.includes("geckoterminal")) add(terminal.length > 0 ? terminal : gecko);
  return out;
}

/** Age of a price when the book was made; null when the source gives no time. */
export function ageAtQuote(price: Observed<Price>, createdAt: number): number | null {
  return price.observedAt === null ? null : createdAt - price.observedAt;
}
