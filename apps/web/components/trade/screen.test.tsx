import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import { describe, expect, it } from "vitest";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { decodeTokens } from "../../lib/trade/testing";
import { defaultPair } from "../../lib/trade/useTrade";
import { markup } from "../../lib/ui/testing";
import { WalletProvider } from "../../lib/wallet/WalletProvider";
import { TradeScreen } from "./TradeScreen";

describe("defaultPair", () => {
  it("opens on SOL → USDC when both are listed, else the first two", () => {
    const tokens = decodeTokens(TOKENS_EXAMPLE);
    expect(defaultPair(tokens)).toMatchObject({ sell: { symbol: "SOL" }, buy: { symbol: "USDC" } });
    expect(defaultPair([...tokens].reverse())).toMatchObject({ sell: { symbol: "SOL" } });
    expect(defaultPair(tokens.slice(0, 1))).toBeNull();
  });
});

describe("SwapPage redirect & TradeScreen", () => {
  it("redirects legacy /swap route directly to /t/SOL", () => {
    const src = readFileSync(join(import.meta.dirname, "../../app/swap/page.tsx"), "utf8");
    expect(src).toContain('redirect("/t/SOL")');
  });

  it("renders the same-chain TradeScreen without the cross-chain panel", () => {
    const html = markup(
      <ApiProvider>
        <WalletProvider>
          <TradeScreen />
        </WalletProvider>
      </ApiProvider>,
    );
    expect(html).toContain('aria-label="Sell amount"');
    expect(html).toContain(">Connect<");
    expect(html).toMatch(/disabled="">Select tokens</);
    expect(html).toContain("No offers yet");
    expect(html).not.toContain("Cross-chain liquidity");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
