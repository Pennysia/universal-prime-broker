/**
 * CONSTRUCTED-EXAMPLE payloads: hand-made wire JSON for tests only. The rules test refuses any
 * import of an example from a non-test file (other examples included, so each file stands
 * alone), and the smoke test looks for the sentinel in production bundles; it sits in string
 * values so it survives minification.
 */
const SENTINEL = "CONSTRUCTED-EXAMPLE";
const T0 = 1_765_400_000_000;

export const META_EXAMPLE = {
  plan: {
    plan: "keyless",
    state: "resolved",
    precision: "minute",
    label: `Keyless · minute candles (${SENTINEL})`,
    resolvedAt: T0,
  },
  capabilities: { orders: false, sender: true, secondCandles: false },
  providers: [
    { id: "jupiter", enabled: true, needsKey: false },
    { id: "raptor", enabled: true, needsKey: false },
    { id: "raydium", enabled: true, needsKey: false },
    { id: "zerox", enabled: false, needsKey: true },
  ],
  attribution: [
    { text: "Price data by CoinGecko", href: "https://www.coingecko.com", where: "trade" },
    {
      text: "On-chain data provided by GeckoTerminal",
      href: "https://www.geckoterminal.com",
      where: "report",
    },
    {
      text: "Powered by CoinGecko API",
      href: "https://www.coingecko.com/en/api/",
      where: "footer",
    },
  ],
  rent: { "spl-token": "2039280", "token-2022": "2074080" },
  assumptions: { bandFloorCentiBps: { candles: "1000", priorTrade: "5000" }, indexLagMs: 120_000 },
};

export const META_UNRESOLVED_EXAMPLE = {
  ...META_EXAMPLE,
  plan: { plan: null, state: "unresolved", precision: null, label: null, resolvedAt: null },
  rent: { "spl-token": null, "token-2022": null },
};
