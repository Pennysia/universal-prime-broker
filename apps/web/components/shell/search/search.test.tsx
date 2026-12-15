import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { enrichTokens } from "../../../lib/market/catalog";
import { PROVIDER_PROFILES } from "../../../lib/providers/catalog";
import { markup } from "../../../lib/ui/testing";
import { GlobalSearchView } from "./GlobalSearch";
import { MAX_RECENT, parseRecent, withFirst } from "./recent";
import { isCommandK, SearchShortcut } from "./SearchShortcut";
import {
  loadSearchNewTokens,
  NEW_TOKENS_CACHE_TTL_MS,
  parseNewTokensResponse,
  resetSearchNewTokensCache,
  SEARCH_FEED_TABS,
  type SearchNewToken,
  selectFeedCards,
} from "./search-feeds";
import { type SearchableToken, searchCatalog } from "./search-index";
import { TokenSuggestions } from "./TokenSuggestions";
import {
  loadSearchUniverse,
  mergeUniverseTokens,
  parseUniverseResponse,
  resetSearchUniverseCache,
  UNIVERSE_CACHE_TTL_MS,
  type UniverseSearchToken,
} from "./universe-cache";

describe("searchCatalog", () => {
  it("returns popular token suggestions and quick jump routes for an empty query", () => {
    const res = searchCatalog("", REVIEWED_TOKENS, PROVIDER_PROFILES);

    expect(res.isEmptyQuery).toBe(true);
    expect(res.tokens.length).toBeGreaterThan(0);
    expect(res.tokens[0]?.sublabel).toBe("SOL");
    expect(res.routes.map((r) => r.href)).toEqual(["/t/SOL", "/report", "/compare", "/portfolio"]);
    expect(res.items.length).toBe(res.tokens.length + res.routes.length);
  });

  it("ranks exact symbol matches ahead of substring matches and supports mint prefixes", () => {
    const sol = searchCatalog("sol");
    expect(sol.tokens[0]?.sublabel).toBe("SOL");
    expect(sol.tokens.some((t) => t.sublabel === "mSOL")).toBe(true);

    const byMintPrefix = searchCatalog("EPjFWdd");
    expect(byMintPrefix.tokens[0]?.sublabel).toBe("USDC");

    const byName = searchCatalog("dogwifhat");
    expect(byName.tokens[0]?.sublabel).toBe("WIF");
  });

  it("matches categories across all 8 types, liquidity providers, and all six quick routes", () => {
    const stables = searchCatalog("stablecoins");
    expect(stables.categories.some((c) => c.href === "/explore?cat=stable")).toBe(true);

    const stocks = searchCatalog("mag7");
    expect(stocks.categories.some((c) => c.href === "/explore?cat=stock")).toBe(true);

    const wrapped = searchCatalog("wrapped");
    expect(wrapped.categories.some((c) => c.href === "/explore?cat=wrapped")).toBe(true);

    const commodity = searchCatalog("gold");
    expect(commodity.categories.some((c) => c.href === "/explore?cat=commodity")).toBe(true);
    expect(
      searchCatalog("gainers").categories.some((c) => c.href === "/explore?tab=rankings#gainers"),
    ).toBe(true);

    const hashflow = searchCatalog("hashflow");
    expect(hashflow.providers[0]?.href).toBe("/providers/hashflow");

    for (const [query, expectedHref] of [
      ["markets", "/markets"],
      ["macro", "/markets"],
      ["swap", "/t/SOL"],
      ["report", "/report"],
      ["compare", "/compare"],
      ["portfolio", "/portfolio"],
      ["perps", "/perps"],
      ["new-tokens", "/new-tokens"],
    ] as const) {
      const res = searchCatalog(query);
      expect(
        res.routes.some((r) => r.href === expectedHref),
        query,
      ).toBe(true);
    }
  });

  it("offers Fill Report audit and direct Open token actions when a base58 Solana address is pasted", () => {
    const addr = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
    const res = searchCatalog(addr);

    expect(res.walletAction).not.toBeNull();
    expect(res.walletAction?.href).toBe(`/report?wallet=${addr}`);
    expect(res.items[0]?.kind).toBe("wallet");
    expect(res.mintAction).not.toBeNull();
    expect(res.mintAction?.href).toBe(`/t/${addr}`);
    expect(res.mintAction?.label).toBe("Open token 9xQe…VFin →");
  });

  it("returns zero results cleanly when nothing matches", () => {
    const res = searchCatalog("zzzznotfound999");
    expect(res.isEmptyQuery).toBe(false);
    expect(res.items).toEqual([]);
  });
});

describe("recent token history helpers", () => {
  const solMint = REVIEWED_TOKENS[0]?.mint ?? "So11111111111111111111111111111111111111112";
  const usdcMint = REVIEWED_TOKENS[1]?.mint ?? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

  it("parses valid unique mints and rejects malformed input", () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("not-json")).toEqual([]);
    expect(parseRecent(JSON.stringify(["bad", solMint, solMint, usdcMint]))).toEqual([
      solMint,
      usdcMint,
    ]);
  });

  it("moves a mint to the front and caps the list at MAX_RECENT", () => {
    const allMints = REVIEWED_TOKENS.map((t) => t.mint);
    const initial = allMints.slice(0, MAX_RECENT);
    expect(withFirst(initial, usdcMint)[0]).toBe(usdcMint);
    expect(withFirst(initial, usdcMint)).toHaveLength(MAX_RECENT);
  });
});

describe("isCommandK", () => {
  it("recognizes Cmd+K and Ctrl+K while rejecting modified combos", () => {
    expect(
      isCommandK({ key: "k", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }),
    ).toBe(true);
    expect(
      isCommandK({ key: "K", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }),
    ).toBe(true);
    expect(
      isCommandK({ key: "k", metaKey: true, ctrlKey: false, altKey: true, shiftKey: false }),
    ).toBe(false);
    expect(
      isCommandK({ key: "/", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }),
    ).toBe(false);
  });
});

describe("GlobalSearchView, SearchShortcut, and TokenSuggestions markup", () => {
  it("renders the combobox search pill, mobile search icon trigger, / shortcut badge, and zero inline styles", () => {
    const html = markup(<GlobalSearchView />);

    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-label="Search tokens"');
    expect(html).toContain(">Cancel<");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-keyshortcuts="/ Control+K Meta+K"');
    expect(html).toContain("<kbd");
    expect(html).toContain(">/<");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders the Browse dropdown with all 5 discovery tabs in order (Trending default), recents, and SearchKeys", () => {
    const enriched = enrichTokens(REVIEWED_TOKENS);
    const html = markup(<GlobalSearchView tokens={enriched} initialOpen />);

    expect(SEARCH_FEED_TABS.map((t) => t.label)).toEqual([
      "Trending",
      "Hot",
      "Top Gainers",
      "Top Losers",
      "Newly Listed",
    ]);
    const order = ["Trending", "Hot", "Top Gainers", "Top Losers", "Newly Listed"].map((label) =>
      html.indexOf(`>${label}<`),
    );
    expect(order.every((i) => i > 0)).toBe(true);
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1] ?? 0).toBeLessThan(order[i] ?? 0);
    }
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Trending</);
    expect(html).toContain('aria-label="Scroll left"');
    expect(html).toContain('aria-label="Scroll right"');
    expect(html).toContain('href="/t/SOL"');
    expect([html.includes(">MCap<"), html.includes(" holders<")]).toEqual([false, false]);
    expect(html).toContain("Recently searched");
    expect(html).toContain("Recently viewed");
    expect(html).toContain("No tokens viewed yet");
    expect(html).toContain("to search");
    expect(html).toContain("to close");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders typed Results dropdown with Tokens (N), providers, See all results, and empty state", () => {
    const matchHtml = markup(<GlobalSearchView initialOpen initialQuery="jup" />);
    expect(matchHtml).toContain('role="listbox"');
    expect(matchHtml).toMatch(/Tokens \(\d+\)/);
    expect(matchHtml).toContain("Providers");
    expect(matchHtml).toContain('href="/t/JUP"');
    expect(matchHtml).toContain('href="/t/JupSOL"');
    expect(matchHtml).toContain('href="/t/JLP"');
    expect(matchHtml).toContain('href="/providers/jupiter"');
    expect(matchHtml).toContain("See all results for");
    expect(matchHtml).toContain("to search");
    expect(matchHtml).not.toMatch(/ style\s*=/);

    const emptyHtml = markup(<GlobalSearchView initialOpen initialQuery="zzzznotfound" />);
    expect(emptyHtml).toContain("No tokens, categories, providers, or routes match");
    expect(emptyHtml).not.toMatch(/ style\s*=/);
  });

  it("renders SearchShortcut and TokenSuggestions standalone with zero inline styles", () => {
    const shortcutHtml = markup(<SearchShortcut inputId="test-input" />);
    expect(shortcutHtml).toContain(">/<");
    expect(shortcutHtml).not.toMatch(/ style\s*=/);

    const suggestions = searchCatalog("").tokens;
    const suggestHtml = markup(
      <TokenSuggestions
        items={suggestions}
        activeId={suggestions[0]?.id ?? null}
        onSelect={() => {}}
        onHover={() => {}}
      />,
    );
    expect(suggestHtml).toContain('aria-selected="true"');
    expect(suggestHtml).toContain('href="/t/SOL"');
    expect(suggestHtml).not.toMatch(/ style\s*=/);
  });

  it("renders Reviewed, Ecosystem, plain max-leverage text (no Perp pill), and direct mint action with zero inline styles", () => {
    const ecoMint = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
    const customTokens: SearchableToken[] = [
      {
        mint: "So11111111111111111111111111111111111111112",
        symbol: "SOL",
        name: "Solana",
        logoUrl: null,
        priceUsd: 140,
        change24hPct: 2.5,
        tier: "reviewed",
        hasPerp: true,
        perpVenues: ["pacifica", "phoenix"],
        maxPerpLeverage: 20,
      },
      {
        mint: ecoMint,
        symbol: "POPCAT",
        name: "Popcat",
        logoUrl: null,
        priceUsd: 0.42,
        change24hPct: 5.1,
        tier: "ecosystem",
        hasPerp: true,
        perpVenues: ["pacifica"],
        maxPerpLeverage: 10,
      },
    ];
    const solHtml = markup(
      <GlobalSearchView tokens={customTokens} initialOpen initialQuery="sol" />,
    );
    expect(solHtml).toContain(">Reviewed<");
    expect(solHtml).toContain(">20x<");
    expect(solHtml).not.toContain(">Perp<");
    expect(solHtml).toContain('href="/t/SOL"');
    expect(solHtml).not.toMatch(/ style\s*=/);

    const ecoHtml = markup(
      <GlobalSearchView tokens={customTokens} initialOpen initialQuery="popcat" />,
    );
    expect(ecoHtml).toContain(">Ecosystem<");
    expect(ecoHtml).toContain(">10x<");
    expect(ecoHtml).not.toContain(">Perp<");
    expect(ecoHtml).toContain(`href="/t/${ecoMint}"`);
    expect(ecoHtml).not.toMatch(/ style\s*=/);

    const unknownMint = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
    const mintHtml = markup(
      <GlobalSearchView tokens={customTokens} initialOpen initialQuery={unknownMint} />,
    );
    expect(mintHtml).toContain("Open token 9xQe…VFin →");
    expect(mintHtml).toContain(`href="/t/${unknownMint}"`);
    expect(mintHtml).not.toMatch(/ style\s*=/);
  });
});

describe("lazy universe cache and merging", () => {
  it("parses valid universe tokens, caches for 5 minutes, and fails closed on errors", async () => {
    resetSearchUniverseCache();
    const solMint = REVIEWED_TOKENS[0]?.mint ?? "So11111111111111111111111111111111111111112";
    const ecoMint = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
    let calls = 0;
    let nowMs = 1_000_000;
    const mockFetch: typeof fetch = async (input) => {
      calls += 1;
      expect(String(input)).toBe("/api/v1/tokens/universe?limit=300");
      return new Response(
        JSON.stringify({
          tokens: [
            {
              mint: solMint,
              symbol: "SOL",
              name: "Solana",
              tier: "reviewed",
              logoUrl: null,
              priceUsd: 150,
              change24hPct: 3.2,
              hasPerp: true,
              perpVenues: ["pacifica", "phoenix"],
              maxPerpLeverage: 20,
              marketCapRank: 6,
            },
            {
              mint: ecoMint,
              symbol: "POPCAT",
              name: "Popcat",
              tier: "ecosystem",
              logoUrl: null,
              priceUsd: 0.45,
              change24hPct: -1.1,
              hasPerp: false,
              perpVenues: [],
              maxPerpLeverage: 1,
              marketCapRank: 180,
            },
            { mint: "", symbol: "BAD", name: "Broken" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const first = await loadSearchUniverse({ fetchFn: mockFetch, now: () => nowMs });
    expect(calls).toBe(1);
    expect(first).toHaveLength(2);

    // Within 5-minute TTL: returns cached with 0 additional fetches.
    nowMs += UNIVERSE_CACHE_TTL_MS - 1_000;
    const second = await loadSearchUniverse({ fetchFn: mockFetch, now: () => nowMs });
    expect(calls).toBe(1);
    expect(second).toEqual(first);

    // Past 5-minute TTL: re-fetches cleanly.
    nowMs += 2_000;
    await loadSearchUniverse({ fetchFn: mockFetch, now: () => nowMs });
    expect(calls).toBe(2);

    // Fails closed on network error when cold.
    resetSearchUniverseCache();
    const failed = await loadSearchUniverse({
      fetchFn: async () => {
        throw new Error("offline");
      },
    });
    expect(failed).toBeNull();
    expect(parseUniverseResponse(null)).toBeNull();

    // Merges reviewed + ecosystem deduplicated by mint, enriching reviewed perp flags.
    const merged = mergeUniverseTokens(
      REVIEWED_TOKENS.slice(0, 2),
      first as readonly UniverseSearchToken[],
    );
    expect(merged).toHaveLength(3);
    expect(merged[0]?.tier).toBe("reviewed");
    expect(merged[0]?.hasPerp).toBe(true);
    expect(merged[0]?.maxPerpLeverage).toBe(20);
    expect(merged[2]?.mint).toBe(ecoMint);
    expect(merged[2]?.tier).toBe("ecosystem");
    expect(merged[2]?.maxPerpLeverage).toBeNull();
  });
});

describe("5-tab discovery feeds and lazy New tokens cache", () => {
  it("ranks Trending, Hot, Top Gainers, and Top Losers accurately (excluding stables on movers, nulls last)", () => {
    const [a, b, c, d, e, f] = enrichTokens(REVIEWED_TOKENS.slice(0, 6));
    if (!a || !b || !c || !d || !e || !f) throw new Error("missing reviewed tokens");
    const row = (
      t: typeof a,
      vol: number,
      mc: number,
      chg: number | null,
      cat: "token" | "stable" = "token",
    ) => ({ ...t, category: cat, volume24hUsd: vol, marketCapUsd: mc, change24hPct: chg });
    const sample = [
      row(a, 500, 1000, 4.5),
      row(b, 900, 5000, 99, "stable"),
      row(c, 500, 2500, -12.4),
      row(d, 1200, 800, 18.2),
      row(e, 300, 400, null),
      row(f, 700, 400, -3.1),
    ];

    expect(selectFeedCards(sample, "trending").map((t) => t.symbol)).toEqual([
      d.symbol,
      b.symbol,
      f.symbol,
      c.symbol,
      a.symbol,
      e.symbol,
    ]);
    expect(selectFeedCards(sample, "hot").map((t) => t.symbol)).toEqual([
      b.symbol,
      c.symbol,
      a.symbol,
      d.symbol,
      f.symbol,
      e.symbol,
    ]);
    expect(selectFeedCards(sample, "gainers").map((t) => t.symbol)).toEqual([
      d.symbol,
      a.symbol,
      f.symbol,
      c.symbol,
      e.symbol,
    ]);
    expect(selectFeedCards(sample, "losers").map((t) => t.symbol)).toEqual([
      c.symbol,
      f.symbol,
      a.symbol,
      d.symbol,
      e.symbol,
    ]);
  });

  it("renders New tab cards with reviewed/mint links, price, holders, liquidity, and empty fallback", async () => {
    const solMint = REVIEWED_TOKENS[0]?.mint ?? "So11111111111111111111111111111111111111112";
    const freshMint = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
    const sampleNew: SearchNewToken[] = [
      {
        mint: solMint,
        symbol: "SOL",
        name: "Solana",
        logoUrl: null,
        priceUsd: "148.25",
        holders: 12500,
        liquidityUsd: 420000,
        volume24hUsd: 98000,
        dex: "Raydium",
      },
      {
        mint: freshMint,
        symbol: "NEWT",
        name: "New Token",
        logoUrl: null,
        priceUsd: 0.0042,
        holders: 340,
        liquidityUsd: 24500,
        volume24hUsd: null,
        dex: null,
      },
    ];

    const populatedHtml = markup(
      <GlobalSearchView initialOpen initialFeed="new" initialNewTokens={sampleNew} />,
    );
    expect(populatedHtml).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Newly Listed</);
    expect(populatedHtml).toContain('href="/t/SOL"');
    expect(populatedHtml).toContain(`href="/t/${freshMint}"`);
    expect(populatedHtml).toContain("$148.25");
    expect(populatedHtml).toContain("$0.0042");
    expect(populatedHtml).toContain("12.5K");
    expect(populatedHtml).toContain("$420K");
    expect(populatedHtml).toContain("Raydium");
    expect(populatedHtml).not.toMatch(/ style\s*=/);

    const emptyHtml = markup(
      <GlobalSearchView initialOpen initialFeed="new" initialNewTokens={[]} />,
    );
    expect(emptyHtml).toContain('href="/new-tokens"');
    expect(emptyHtml).toContain("Browse New Tokens");

    resetSearchNewTokensCache();
    let calls = 0;
    let nowMs = 500_000;
    const mockFetch: typeof fetch = async (input) => {
      calls += 1;
      expect(String(input)).toBe("/api/v1/new-tokens?filter=all");
      return new Response(JSON.stringify({ tokens: [...sampleNew, { mint: "" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const first = await loadSearchNewTokens({ fetchFn: mockFetch, now: () => nowMs });
    expect(calls).toBe(1);
    expect(first).toHaveLength(2);
    nowMs += NEW_TOKENS_CACHE_TTL_MS - 1_000;
    expect(await loadSearchNewTokens({ fetchFn: mockFetch, now: () => nowMs })).toEqual(first);
    expect(calls).toBe(1);
    nowMs += 2_000;
    await loadSearchNewTokens({ fetchFn: mockFetch, now: () => nowMs });
    expect(calls).toBe(2);
    resetSearchNewTokensCache();
    expect(
      await loadSearchNewTokens({
        fetchFn: async () => {
          throw new Error("offline");
        },
      }),
    ).toBeNull();
    expect(parseNewTokensResponse(null)).toBeNull();
  });
});
