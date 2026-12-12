import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import {
  CrossChainIntentPanel,
  type IntentChainConfig,
  type IntentQuoteBook,
} from "./CrossChainIntentPanel";

const CHAINS: readonly IntentChainConfig[] = [
  {
    id: "solana",
    name: "Solana",
    kind: "solana",
    native: "So11111111111111111111111111111111111111112",
    usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
  {
    id: "ethereum",
    name: "Ethereum",
    kind: "evm",
    usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  },
  {
    id: "arbitrum",
    name: "Arbitrum",
    kind: "evm",
    usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  },
  { id: "base", name: "Base", kind: "evm", usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  {
    id: "optimism",
    name: "Optimism",
    kind: "evm",
    usdc: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
  },
  {
    id: "polygon",
    name: "Polygon",
    kind: "evm",
    usdc: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
  },
  {
    id: "avalanche",
    name: "Avalanche",
    kind: "evm",
    usdc: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
  },
  { id: "bsc", name: "BNB Chain", kind: "evm", usdc: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d" },
];

const SAMPLE_BOOK: IntentQuoteBook = {
  fromChain: "arbitrum",
  toChain: "solana",
  offers: [
    {
      solver: "lifi",
      amountOutRaw: "498250000",
      etaSec: 18,
      feeUsd: "1.75",
      protocol: "Mayan / LI.FI",
    },
    {
      solver: "relay",
      amountOutRaw: "499400000",
      etaSec: 3,
      feeUsd: "0.60",
      protocol: "Relay Intent",
    },
    {
      solver: "mayan",
      amountOutRaw: "499125000",
      etaSec: 5,
      feeUsd: "0.875",
      protocol: "Swift",
    },
  ],
  outcomes: [
    { solver: "mayan", status: "ok" },
    { solver: "debridge", status: "timeout" },
    { solver: "lifi", status: "ok" },
    { solver: "relay", status: "ok" },
  ],
};

describe("CrossChainIntentPanel", () => {
  it("renders initial controls, all 8 chains, amount presets, and zero inline styles", () => {
    const html = markup(<CrossChainIntentPanel initialChains={CHAINS} />);
    expect(html).toContain("Cross-chain liquidity · 4 intent solvers");
    expect(html).toContain("Compare intent solvers");
    for (const c of CHAINS) expect(html).toContain(c.name);
    for (const label of ["$100", "$500", "$1,000", "1 SOL"]) expect(html).toContain(label);
    expect(html).toContain("Pick chains and an amount");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("ranks offers strictly by net output with #1 Best badge, formatted amounts, ETA, fee, and status pills", () => {
    const html = markup(<CrossChainIntentPanel initialChains={CHAINS} initialBook={SAMPLE_BOOK} />);
    expect(html).toContain("#1 Best");
    expect(html).toContain("499.4 USDC");
    expect(html).toContain("499.125 USDC");
    expect(html).toContain("498.25 USDC");
    expect(html).toContain("~3s");
    expect(html).toContain("$0.60");
    expect(html).toContain("timeout");
    // Relay (499.4) must appear ahead of Mayan (499.125) and LI.FI (498.25) in table order.
    const tbody = html.slice(html.indexOf("<tbody>"));
    expect(tbody.indexOf("Relay")).toBeLessThan(tbody.indexOf("Mayan Swift"));
    expect(tbody.indexOf("Mayan Swift")).toBeLessThan(tbody.indexOf("LI.FI"));
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders fail-closed error and empty states without synthesizing quotes", () => {
    const errHtml = markup(
      <CrossChainIntentPanel
        initialChains={CHAINS}
        initialError="Intent solvers unavailable right now. No quote synthesized."
      />,
    );
    expect(errHtml).toContain('role="alert"');
    expect(errHtml).toContain("No quote synthesized");
    expect(errHtml).not.toContain("#1 Best");
    expect(errHtml).not.toMatch(/ style\s*=/);

    const emptyHtml = markup(
      <CrossChainIntentPanel
        initialChains={CHAINS}
        initialBook={{
          ...SAMPLE_BOOK,
          offers: [],
          outcomes: [
            { solver: "mayan", status: "no_route" },
            { solver: "debridge", status: "unavailable" },
            { solver: "lifi", status: "no_route" },
            { solver: "relay", status: "no_route" },
          ],
        }}
      />,
    );
    expect(emptyHtml).toContain("No cross-chain intent routes returned");
    expect(emptyHtml).toContain("no_route");
    expect(emptyHtml).toContain("unavailable");
  });
});
