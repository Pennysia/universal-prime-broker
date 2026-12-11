import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import { describe, expect, it } from "vitest";
import SwapPage from "../../app/swap/page";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { decodeTokens } from "../../lib/trade/testing";
import { defaultPair } from "../../lib/trade/useTrade";
import { markup } from "../../lib/ui/testing";

describe("defaultPair", () => {
  it("opens on SOL → USDC when both are listed, else the first two", () => {
    const tokens = decodeTokens(TOKENS_EXAMPLE);
    expect(defaultPair(tokens)).toMatchObject({ sell: { symbol: "SOL" }, buy: { symbol: "USDC" } });
    expect(defaultPair([...tokens].reverse())).toMatchObject({ sell: { symbol: "SOL" } });
    expect(defaultPair(tokens.slice(0, 1))).toBeNull();
  });
});

describe("SwapPage", () => {
  it("renders the form, the wallet button and a disabled button before data arrives", () => {
    const html = markup(
      <ApiProvider>
        <SwapPage />
      </ApiProvider>,
    );
    expect(html).toContain("<h1>Trade</h1>");
    expect(html).toContain('aria-label="Sell amount"');
    expect(html).toContain(">Connect<");
    expect(html).toMatch(/disabled="">Select tokens</);
    expect(html).toContain("No offers yet");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
