import type { UnixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { markup } from "../../lib/ui/testing";
import { WalletProvider } from "../../lib/wallet/WalletProvider";
import type { PerpsMarketItem } from "./provider-groups";
import { TokenPerpsPanel } from "./TokenPerpsPanel";
import { TokenProduct } from "./TokenProduct";

function mustToken(symbol: string) {
  const found = REVIEWED_TOKENS.find((t) => t.symbol === symbol);
  if (found === undefined) throw new Error(`missing reviewed token ${symbol}`);
  return found;
}

const SOL = mustToken("SOL");
const USDC = mustToken("USDC");

const INLINE_ATTR = ["sty", "le="].join("");

const SAMPLE_SOL_MARKETS: readonly PerpsMarketItem[] = [
  {
    symbol: "SOL",
    venue: "pacifica",
    markPriceUsd: "162.45",
    indexPriceUsd: "162.40",
    fundingRateHourlyBps: 0.42,
    openInterestUsd: "48500000",
    maxLeverage: 50,
    minNotionalUsd: "10",
    takerFeeBps: 3.5,
    maintenanceMarginBps: 50,
    observedAt: 1_797_000_000_000 as UnixMs,
  },
  {
    symbol: "SOL",
    venue: "hyperliquid",
    markPriceUsd: "162.48",
    indexPriceUsd: "162.40",
    fundingRateHourlyBps: -0.15,
    openInterestUsd: "312000000",
    maxLeverage: 20,
    minNotionalUsd: "10",
    takerFeeBps: 4.5,
    maintenanceMarginBps: 50,
    observedAt: 1_797_000_000_000 as UnixMs,
  },
];

describe("Perp-enabled vs non-perp token gating", () => {
  it("renders cross-venue TokenPerpsPanel cleanly for perp-enabled tokens and returns empty for non-perp tokens", () => {
    const html = markup(
      <TokenPerpsPanel symbol="SOL" markets={SAMPLE_SOL_MARKETS} onTradeVenue={() => {}} />,
    );
    expect(html).toContain("2 live");
    expect(html).toContain("1 executable");
    expect(html).toContain("Up to 50x");
    expect(html).toContain("Pacifica");
    expect(html).toContain("Hyperliquid");
    expect(html).toContain("$360.50M");
    expect(html).toContain(">Trade<");
    expect(html).toContain("Analytics ↗");
    expect(html).not.toContain(INLINE_ATTR);

    const emptyHtml = markup(<TokenPerpsPanel symbol="USDC" markets={[]} />);
    expect(emptyHtml).toBe("");
  });

  it("shows perp Buy/Long + leverage controls on SOL and pure Spot Buy/Sell with zero perp UI on USDC", () => {
    const solHtml = markup(
      <ApiProvider>
        <WalletProvider>
          <TokenProduct token={SOL} />
        </WalletProvider>
      </ApiProvider>,
    );
    expect(solHtml).toContain(">Buy/Long<");
    expect(solHtml).toContain(">Sell/Short<");
    expect(solHtml).toContain(">1x<");

    const usdcHtml = markup(
      <ApiProvider>
        <WalletProvider>
          <TokenProduct token={USDC} />
        </WalletProvider>
      </ApiProvider>,
    );
    expect(usdcHtml).toContain(">Buy<");
    expect(usdcHtml).toContain(">Sell<");
    expect(usdcHtml).not.toContain(">Buy/Long<");
    expect(usdcHtml).not.toContain(">Sell/Short<");
    expect(usdcHtml).not.toContain("No leverage for this token yet");
    expect(usdcHtml).not.toContain('id="pd-tab-perps"');
  });
});
