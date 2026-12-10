/**
 * CONSTRUCTED-EXAMPLE payloads: hand-made wire JSON for tests only. The rules test refuses any
 * import of an example from a non-test file (other examples included, so each file stands
 * alone), and the smoke test looks for the sentinel in production bundles; it sits in string
 * values so it survives minification.
 */
const SENTINEL = "CONSTRUCTED-EXAMPLE";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const POOL = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";

export const TOKENS_EXAMPLE = {
  tokens: [
    {
      mint: SOL,
      symbol: "SOL",
      name: `Solana (${SENTINEL})`,
      decimals: 9,
      program: "spl-token",
      coingeckoId: "solana",
      logoUrl: null,
      referencePool: POOL,
    },
    {
      mint: USDC,
      symbol: "USDC",
      name: `USD Coin (${SENTINEL})`,
      decimals: 6,
      program: "spl-token",
      coingeckoId: "usd-coin",
      logoUrl: null,
      referencePool: POOL,
    },
  ],
};
