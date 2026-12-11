import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { enrichTokens } from "../../../lib/market/catalog";
import { PROVIDER_PROFILES } from "../../../lib/providers/catalog";
import { markup } from "../../../lib/ui/testing";
import { GlobalSearchView } from "./GlobalSearch";
import { isCommandK, SearchShortcut } from "./SearchShortcut";
import { searchCatalog } from "./search-index";
import { TokenSuggestions } from "./TokenSuggestions";

describe("searchCatalog", () => {
  it("returns popular token suggestions and quick jump routes for an empty query", () => {
    const res = searchCatalog("", REVIEWED_TOKENS, PROVIDER_PROFILES);

    expect(res.isEmptyQuery).toBe(true);
    expect(res.tokens.length).toBeGreaterThan(0);
    expect(res.tokens[0]?.sublabel).toBe("SOL");
    expect(res.routes.map((r) => r.href)).toEqual(["/swap", "/report", "/compare", "/portfolio"]);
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

  it("matches categories, liquidity providers, and all six quick routes", () => {
    const stables = searchCatalog("stablecoins");
    expect(stables.categories.some((c) => c.href === "/category/stables")).toBe(true);

    const hashflow = searchCatalog("hashflow");
    expect(hashflow.providers[0]?.href).toBe("/providers/hashflow");

    for (const [query, expectedHref] of [
      ["swap", "/swap"],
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

  it("offers a direct Fill Report audit action when a Solana wallet address is pasted", () => {
    const wallet = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
    const res = searchCatalog(wallet);

    expect(res.walletAction).not.toBeNull();
    expect(res.walletAction?.href).toBe(`/report?wallet=${wallet}`);
    expect(res.items[0]?.kind).toBe("wallet");
  });

  it("returns zero results cleanly when nothing matches", () => {
    const res = searchCatalog("zzzznotfound999");
    expect(res.isEmptyQuery).toBe(false);
    expect(res.items).toEqual([]);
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
  it("renders the combobox search pill with / shortcut badge and zero inline styles", () => {
    const html = markup(<GlobalSearchView />);

    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-keyshortcuts="/ Control+K Meta+K"');
    expect(html).toContain("<kbd");
    expect(html).toContain(">/<");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders instant TokenSuggestions when open with an empty query", () => {
    const enriched = enrichTokens(REVIEWED_TOKENS);
    const html = markup(<GlobalSearchView tokens={enriched} initialOpen />);

    expect(html).toContain('role="listbox"');
    expect(html).toContain("Popular tokens");
    expect(html).toContain("Quick jump");
    expect(html).toContain('href="/t/SOL"');
    expect(html).toContain('href="/swap"');
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders grouped token, provider, and empty-state search results with zero inline styles", () => {
    const matchHtml = markup(<GlobalSearchView initialOpen initialQuery="jup" />);
    expect(matchHtml).toContain("Tokens");
    expect(matchHtml).toContain("Providers");
    expect(matchHtml).toContain('href="/t/JUP"');
    expect(matchHtml).toContain('href="/providers/jupiter"');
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
});
