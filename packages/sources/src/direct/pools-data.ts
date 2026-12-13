/**
 * Live-verified Solana mainnet pool addresses across direct on-chain Solana venues
 * (verified 2026-12-13 / 2026-12-14 via Solana mainnet RPC and GeckoTerminal mainnet index).
 */
import { type Mint, mint } from "@upb/core/model/amount";
import type { DirectVenueProviderId } from "./pools-directory";

export const SOL_MINT = mint("So11111111111111111111111111111111111111112");
export const USDC_MINT = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const USDT_MINT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
export const JUP_MINT = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
export const BONK_MINT = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
export const WETH_MINT = mint("7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs");
export const WBTC_MINT = mint("3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh");
export const PUMP_MINT = mint("pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn");
export const JITOSOL_MINT = mint("J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn");
export const BSOL_MINT = mint("bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1");
export const JUPSOL_MINT = mint("jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v");

export interface RawPoolRow {
  readonly p: string;
  readonly v: DirectVenueProviderId;
  readonly l: string;
  readonly a: Mint;
  readonly b: Mint;
  readonly fn: bigint;
  readonly fd: bigint;
}

const r = (
  p: string,
  v: DirectVenueProviderId,
  l: string,
  a: Mint,
  b: Mint,
  fn: bigint,
  fd: bigint,
): RawPoolRow => ({ p, v, l, a, b, fn, fd });

const M = 1_000_000n;
const K = 10_000n;

export const MAINNET_POOL_ROWS: readonly RawPoolRow[] = [
  r(
    "47hq28mcL7q5GhBg7epyGF2dnuJd4MKFt8QhT7CzYUp4",
    "raydium_cpmm",
    "Raydium CPMM (SOL/USDC)",
    SOL_MINT,
    USDC_MINT,
    3_000n,
    M,
  ),
  r(
    "AddZXoGEs6pR6bgp51vjNasKN8jFnizsu6j5P3PSphqk",
    "raydium_cpmm",
    "Raydium CPMM (SOL/USDT)",
    SOL_MINT,
    USDT_MINT,
    3_000n,
    M,
  ),
  r(
    "BakaWqcYAhwR2oGWBw3iHzmSiJqQ3j1uvvBm4DPxg1dU",
    "raydium_cpmm",
    "Raydium CPMM (JUP/SOL)",
    JUP_MINT,
    SOL_MINT,
    2_500n,
    M,
  ),
  r(
    "5hinZuqbN8Va93CMWSHZJBAUKdgN99FXAD2g3spnHy7N",
    "raydium_cpmm",
    "Raydium CPMM (BONK/SOL)",
    BONK_MINT,
    SOL_MINT,
    2_500n,
    M,
  ),
  r(
    "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
    "raydium_amm",
    "Raydium AMM v4 (SOL/USDC)",
    SOL_MINT,
    USDC_MINT,
    25n,
    K,
  ),
  r(
    "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj",
    "raydium_clmm",
    "Raydium CLMM (SOL/USDC)",
    SOL_MINT,
    USDC_MINT,
    400n,
    M,
  ),
  r(
    "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
    "raydium_clmm",
    "Raydium CLMM (SOL/USDC 4bp)",
    SOL_MINT,
    USDC_MINT,
    400n,
    M,
  ),
  r(
    "3nMFwZXwY1s1M5s8vYAHqd4wGs4iSxXE4LRoUMMYqEgF",
    "raydium_clmm",
    "Raydium CLMM (SOL/USDT)",
    SOL_MINT,
    USDT_MINT,
    400n,
    M,
  ),
  r(
    "45ssPkUQs1ssbeDqxD2mZrMdJYAXF7GyQyhS5xDXuWC5",
    "raydium_clmm",
    "Raydium CLMM (PUMP/SOL)",
    PUMP_MINT,
    SOL_MINT,
    2_500n,
    M,
  ),
  r(
    "Dwgaka8QiSkFQ3bGXhZpmncM63DwhjK5zzQRiqt9WA8K",
    "raydium_clmm",
    "Raydium CLMM (PUMP/USDC)",
    PUMP_MINT,
    USDC_MINT,
    2_500n,
    M,
  ),
  r(
    "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
    "orca",
    "Orca Whirlpool (SOL/USDC)",
    SOL_MINT,
    USDC_MINT,
    400n,
    M,
  ),
  r(
    "HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF",
    "orca",
    "Orca Whirlpool (ETH/SOL)",
    WETH_MINT,
    SOL_MINT,
    500n,
    M,
  ),
  r(
    "B5EwJVDuAauzUEEdwvbuXzbFFgEYnUqqS37TUM1c4PQA",
    "orca",
    "Orca Whirlpool (WBTC/SOL)",
    WBTC_MINT,
    SOL_MINT,
    500n,
    M,
  ),
  r(
    "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW",
    "orca",
    "Orca Whirlpool (PUMP/SOL)",
    PUMP_MINT,
    SOL_MINT,
    3_000n,
    M,
  ),
  r(
    "4AFAkCSkSNmra64irggEFd8ZtF4WCtFe51qVaFFNBL2D",
    "orca",
    "Orca Whirlpool (PUMP/USDC)",
    PUMP_MINT,
    USDC_MINT,
    3_000n,
    M,
  ),
  r(
    "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6",
    "meteora_dlmm",
    "Meteora DLMM (SOL/USDC)",
    SOL_MINT,
    USDC_MINT,
    400n,
    M,
  ),
  r(
    "HTvjzsfX3yU6BUodCjZ5vZkUrAxMDTrBs3CJaq43ashR",
    "meteora_dlmm",
    "Meteora DLMM (SOL/USDC 1bp)",
    SOL_MINT,
    USDC_MINT,
    100n,
    M,
  ),
  r(
    "HbjYfcWZBjCBYTJpZkLGxqArVmZVu3mQcRudb6Wg1sVh",
    "meteora_dlmm",
    "Meteora DLMM (PUMP/SOL)",
    PUMP_MINT,
    SOL_MINT,
    2_000n,
    M,
  ),
  r(
    "DJNtGuBGEQiUCWE8F981M2C3ZghZt2XLD8f2sQdZ6rsZ",
    "pancakeswap",
    "PancakeSwap CLMM (SOL/USDC)",
    SOL_MINT,
    USDC_MINT,
    500n,
    M,
  ),
  r(
    "5YPxToTobawvkbn5rkWKYDhZqHf5v6LAtRLNPGiq6U2A",
    "pancakeswap",
    "PancakeSwap CLMM (PUMP/SOL)",
    PUMP_MINT,
    SOL_MINT,
    2_500n,
    M,
  ),
  r(
    "23XoPQqGw9WMsLoqTu8HMzJLD6RnXsufbKyWPLJywsCT",
    "byreal",
    "Byreal CLMM (USDT/USDC)",
    USDT_MINT,
    USDC_MINT,
    100n,
    M,
  ),
  r(
    "2uF4Xh61rDwxnG9woyxsVQP7zuA6kLFpb3NvnRQeoiSd",
    "pumpswap",
    "PumpSwap (PUMP/USDC)",
    PUMP_MINT,
    USDC_MINT,
    25n,
    K,
  ),
  r(
    "YAkoNb6HKmSxQN9L8hiBE5tPJRsniSSMzND1boHmZxe",
    "saber",
    "Saber StableSwap (USDC/USDT)",
    USDC_MINT,
    USDT_MINT,
    4n,
    K,
  ),
];
