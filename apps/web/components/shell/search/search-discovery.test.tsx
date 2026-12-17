import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { markup } from "../../../lib/ui/testing";
import { GlobalSearchView } from "./GlobalSearch";
import { isCompactSearchViewport, SEARCH_MOBILE_MEDIA } from "./GlobalSearchView";
import {
  loadVerifiedMints,
  POOL_SEARCH_CACHE_TTL_MS,
  parsePoolSearchResponse,
  parseVerifiedMintsResponse,
  poolHitsToSearchItems,
  resetPoolSearchCache,
  resetVerifiedMintsCache,
  type SearchPoolHit,
  searchUnlistedPools,
  shouldFetchUnlistedPools,
  VERIFIED_MINTS_CACHE_TTL_MS,
} from "./pool-discovery";
import { visibleResultGroups } from "./SearchResults";
import { searchCatalog } from "./search-index";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const UNLISTED_MINT = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
const POOL_ADDR = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

const SAMPLE_POOL: SearchPoolHit = {
  poolAddress: POOL_ADDR,
  name: "POPCAT / SOL",
  dex: "raydium",
  priceUsd: 0.42,
  change24hPct: 14.5,
  volume24hUsd: 8_500_000,
  reserveUsd: 2_100_000,
  baseTokenMint: UNLISTED_MINT,
  quoteTokenMint: SOL_MINT,
  reviewedSymbol: null,
};

describe("GlobalSearch unlisted Solana pool lookup and CG Verified badge", () => {
  it("triggers unlisted pool search only for >=2 chars with few local matches or Solana mints", () => {
    expect(shouldFetchUnlistedPools("a", 0)).toBe(false);
    expect(shouldFetchUnlistedPools("  ", 0)).toBe(false);
    expect(shouldFetchUnlistedPools("popcat", 0)).toBe(true);
    expect(shouldFetchUnlistedPools("popcat", 2)).toBe(true);
    expect(shouldFetchUnlistedPools("sol", 5)).toBe(false);
    expect(shouldFetchUnlistedPools(UNLISTED_MINT, 5)).toBe(true);
  });

  it("caches verified mints in memory for 6h and pool search for 60s, failing closed on errors", async () => {
    resetVerifiedMintsCache();
    let vCalls = 0;
    let nowMs = 2_000_000;
    const vFetch: typeof fetch = async (input) => {
      vCalls += 1;
      expect(String(input)).toBe("/api/v1/market/verified-mints");
      return new Response(JSON.stringify({ mints: [SOL_MINT, UNLISTED_MINT, "bad"] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const first = await loadVerifiedMints({ fetchFn: vFetch, now: () => nowMs });
    expect(vCalls).toBe(1);
    expect(first?.has(SOL_MINT)).toBe(true);
    expect(first?.has(UNLISTED_MINT)).toBe(true);
    expect(first?.has("bad")).toBe(false);

    nowMs += VERIFIED_MINTS_CACHE_TTL_MS - 1_000;
    expect(await loadVerifiedMints({ fetchFn: vFetch, now: () => nowMs })).toEqual(first);
    expect(vCalls).toBe(1);

    nowMs += 2_000;
    await loadVerifiedMints({ fetchFn: vFetch, now: () => nowMs });
    expect(vCalls).toBe(2);

    resetVerifiedMintsCache();
    expect(
      await loadVerifiedMints({
        fetchFn: async () => {
          throw new Error("offline");
        },
      }),
    ).toBeNull();
    expect(parseVerifiedMintsResponse(null)).toBeNull();

    resetPoolSearchCache();
    let pCalls = 0;
    const pFetch: typeof fetch = async (input) => {
      pCalls += 1;
      expect(String(input)).toBe("/api/v1/market/pool-search?q=popcat");
      return new Response(JSON.stringify({ pools: [SAMPLE_POOL, { poolAddress: "" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const p1 = await searchUnlistedPools("popcat", { fetchFn: pFetch, now: () => nowMs });
    expect(pCalls).toBe(1);
    expect(p1).toHaveLength(1);

    nowMs += POOL_SEARCH_CACHE_TTL_MS - 1_000;
    expect(await searchUnlistedPools("POPCAT", { fetchFn: pFetch, now: () => nowMs })).toEqual(p1);
    expect(pCalls).toBe(1);

    nowMs += 2_000;
    await searchUnlistedPools("popcat", { fetchFn: pFetch, now: () => nowMs });
    expect(pCalls).toBe(2);
    expect(parsePoolSearchResponse(null)).toBeNull();
  });

  it("renders unlisted Solana pool results with 1-click /t/[mint] link and CG Verified badge", () => {
    const items = poolHitsToSearchItems([SAMPLE_POOL]);
    expect(items).toHaveLength(1);
    expect(items[0]?.href).toBe(`/t/${UNLISTED_MINT}`);
    expect(items[0]?.sublabel).toContain("raydium");

    const res = searchCatalog("popcat");
    const groups = visibleResultGroups(res, items);
    expect(groups.items.some((i) => i.href === `/t/${UNLISTED_MINT}`)).toBe(true);

    const html = markup(
      <GlobalSearchView
        initialOpen
        initialQuery="popcat"
        initialVerifiedMints={[SOL_MINT, UNLISTED_MINT]}
        initialPoolResults={[SAMPLE_POOL]}
      />,
    );
    expect(html).toContain("Solana pools (1)");
    expect(html).toContain("POPCAT / SOL");
    expect(html).toContain(`href="/t/${UNLISTED_MINT}"`);
    expect(html).toContain("CG Verified");
    expect(html).not.toContain("No tokens, categories, providers, or routes match");
    expect(html).not.toMatch(/ style\s*=/);

    const solHtml = markup(
      <GlobalSearchView
        initialOpen
        initialQuery="sol"
        initialVerifiedMints={[SOL_MINT]}
        initialPoolResults={[]}
      />,
    );
    expect(solHtml).toContain("CG Verified");
    expect(solHtml).not.toMatch(/ style\s*=/);
  });

  it("dismisses desktop dropdown after resizing from mobile via live viewport media query and outside pointerdown/Escape", () => {
    expect(SEARCH_MOBILE_MEDIA).toBe("(max-width: 1279px)");
    expect(isCompactSearchViewport((q) => ({ matches: q === SEARCH_MOBILE_MEDIA }))).toBe(true);
    expect(isCompactSearchViewport(() => ({ matches: false }))).toBe(false);

    const viewSrc = readFileSync(join(import.meta.dirname, "GlobalSearchView.tsx"), "utf8");
    expect(viewSrc).not.toContain("setMobileModal");
    expect(viewSrc).toContain('document.addEventListener("pointerdown", onPointerDown)');
    expect(viewSrc).toContain('window.addEventListener("keydown", onWindowKeyDown)');
    expect(viewSrc).toContain("if (isCompactSearchViewport()) return;");
  });
});
