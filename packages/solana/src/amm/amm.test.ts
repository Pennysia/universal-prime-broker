import { type Address, getAddressDecoder } from "@solana/kit";
import { mint } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { TOKEN_PROGRAM } from "../constants";
import type { OrderAccounts } from "../tx/compose";
import { checkSwap } from "../tx/policy/swap";
import { reasonOf } from "../tx/refuse";
import type { AccountInfo, Ix } from "../types";
import {
  buildOrcaWhirlpoolSwapIx,
  buildRaydiumClmmSwapIx,
  ORCA_WHIRLPOOL_PROGRAM,
  RAYDIUM_CLMM_PROGRAM,
} from "./clmm";
import {
  buildMeteoraDammV2SwapIx,
  buildPumpSwapIx,
  buildRaydiumAmmV4SwapIx,
  buildRaydiumCpmmSwapIx,
  METEORA_DAMM_V2_PROGRAM,
  PUMPSWAP_PROGRAM,
  RAYDIUM_AMM_V4_PROGRAM,
  RAYDIUM_CPMM_PROGRAM,
} from "./cpmm";
import {
  buildMeteoraDbcSwapIx,
  buildMeteoraDlmmSwapIx,
  METEORA_DBC_PROGRAM,
  METEORA_DLMM_PROGRAM,
} from "./dlmm";
import {
  buildManifestSwapIx,
  buildRaydiumLaunchLabSwapIx,
  MANIFEST_PROGRAM,
  RAYDIUM_LAUNCHLAB_PROGRAM,
} from "./orderbook";
import { DIRECT_AMM_RULES, DIRECT_AMM_VENUES, findAmmRule, findAmmVenue } from "./registry";
import {
  buildSaberSwapIx,
  buildSanctumInfinitySwapIx,
  SABER_PROGRAM,
  SANCTUM_INFINITY_PROGRAM,
} from "./stableswap";
import { readU32Le, readU64Le, U64_MAX } from "./types";

const addrDecoder = getAddressDecoder();

function makeAddr(seed: number): Address {
  const bytes = new Uint8Array(32);
  bytes[0] = (seed >> 8) & 0xff;
  bytes[1] = seed & 0xff;
  bytes[31] = 1;
  return addrDecoder.decode(bytes);
}

const A = Array.from({ length: 24 }, (_, i) => makeAddr(i + 10));
const WALLET = A[0] as Address;
const USER_IN = A[1] as Address;
const USER_OUT = A[2] as Address;
const POOL = A[3] as Address;
const MINT_A = A[4] as Address;
const MINT_B = A[5] as Address;
const VAULT_A = A[6] as Address;
const VAULT_B = A[7] as Address;
const CONFIG = A[8] as Address;
const ORACLE = A[9] as Address;
const AUTH = A[10] as Address;
const EVENT_AUTH = A[11] as Address;
const EXTRA_1 = A[12] as Address;
const EXTRA_2 = A[13] as Address;
const EXTRA_3 = A[14] as Address;
const GUARD_0 = A[15] as Address;
const GUARD_1 = A[16] as Address;

const COMMON_MINTS = {
  baseMint: MINT_A,
  quoteMint: MINT_B,
  baseVault: VAULT_A,
  quoteVault: VAULT_B,
  baseTokenProgram: TOKEN_PROGRAM,
  quoteTokenProgram: TOKEN_PROGRAM,
  eventAuthority: EVENT_AUTH,
};

function buildAllSwapInstructions(): { name: string; program: Address; ix: Ix }[] {
  return [
    {
      name: "Raydium CPMM",
      program: RAYDIUM_CPMM_PROGRAM,
      ix: buildRaydiumCpmmSwapIx({
        payer: WALLET,
        ammConfig: CONFIG,
        pool: POOL,
        userTokenIn: USER_IN,
        userTokenOut: USER_OUT,
        vaultIn: VAULT_A,
        vaultOut: VAULT_B,
        tokenInProgram: TOKEN_PROGRAM,
        tokenOutProgram: TOKEN_PROGRAM,
        mintIn: MINT_A,
        mintOut: MINT_B,
        observation: ORACLE,
        amountIn: 100_000n,
        minOut: 95_000n,
      }),
    },
    {
      name: "Raydium AMM v4",
      program: RAYDIUM_AMM_V4_PROGRAM,
      ix: buildRaydiumAmmV4SwapIx({
        pool: POOL,
        authority: AUTH,
        coinVault: VAULT_A,
        pcVault: VAULT_B,
        userTokenIn: USER_IN,
        userTokenOut: USER_OUT,
        user: WALLET,
        amountIn: 100_000n,
        minOut: 95_000n,
      }),
    },
    {
      name: "PumpSwap buy",
      program: PUMPSWAP_PROGRAM,
      ix: buildPumpSwapIx({
        ...COMMON_MINTS,
        side: "buy",
        pool: POOL,
        user: WALLET,
        userBaseAccount: USER_OUT,
        userQuoteAccount: USER_IN,
        poolBaseVault: VAULT_A,
        poolQuoteVault: VAULT_B,
        userVolumeAccumulator: EXTRA_1,
        protocolFeeRecipientAta: EXTRA_2,
        amountIn: 50_000n,
        minOut: 40_000n,
      }),
    },
    {
      name: "PumpSwap sell",
      program: PUMPSWAP_PROGRAM,
      ix: buildPumpSwapIx({
        ...COMMON_MINTS,
        side: "sell",
        pool: POOL,
        user: WALLET,
        userBaseAccount: USER_IN,
        userQuoteAccount: USER_OUT,
        poolBaseVault: VAULT_A,
        poolQuoteVault: VAULT_B,
        userVolumeAccumulator: EXTRA_1,
        protocolFeeRecipientAta: EXTRA_2,
        amountIn: 50_000n,
        minOut: 40_000n,
      }),
    },
    {
      name: "Meteora DAMM v2",
      program: METEORA_DAMM_V2_PROGRAM,
      ix: buildMeteoraDammV2SwapIx({
        pool: POOL,
        userTokenIn: USER_IN,
        userTokenOut: USER_OUT,
        tokenAVault: VAULT_A,
        tokenBVault: VAULT_B,
        tokenAMint: MINT_A,
        tokenBMint: MINT_B,
        user: WALLET,
        tokenAProgram: TOKEN_PROGRAM,
        tokenBProgram: TOKEN_PROGRAM,
        eventAuthority: EVENT_AUTH,
        amountIn: 100_000n,
        minOut: 98_000n,
      }),
    },
    {
      name: "Orca Whirlpool",
      program: ORCA_WHIRLPOOL_PROGRAM,
      ix: buildOrcaWhirlpoolSwapIx({
        tokenProgramA: TOKEN_PROGRAM,
        tokenProgramB: TOKEN_PROGRAM,
        user: WALLET,
        pool: POOL,
        tokenMintA: MINT_A,
        tokenMintB: MINT_B,
        userTokenA: USER_IN,
        tokenVaultA: VAULT_A,
        userTokenB: USER_OUT,
        tokenVaultB: VAULT_B,
        tickArrays: [EXTRA_1, EXTRA_2, EXTRA_3],
        oracle: ORACLE,
        aToB: true,
        amountIn: 250_000n,
        minOut: 240_000n,
      }),
    },
    {
      name: "Raydium CLMM",
      program: RAYDIUM_CLMM_PROGRAM,
      ix: buildRaydiumClmmSwapIx({
        user: WALLET,
        ammConfig: CONFIG,
        pool: POOL,
        userTokenIn: USER_IN,
        userTokenOut: USER_OUT,
        vaultIn: VAULT_A,
        vaultOut: VAULT_B,
        observation: ORACLE,
        mintIn: MINT_A,
        mintOut: MINT_B,
        bitmapExtension: EXTRA_1,
        tickArrays: [EXTRA_2, EXTRA_3],
        amountIn: 250_000n,
        minOut: 240_000n,
      }),
    },
    {
      name: "Meteora DLMM",
      program: METEORA_DLMM_PROGRAM,
      ix: buildMeteoraDlmmSwapIx({
        lbPair: POOL,
        bitmapExtension: null,
        reserveX: VAULT_A,
        reserveY: VAULT_B,
        userTokenIn: USER_IN,
        userTokenOut: USER_OUT,
        tokenXMint: MINT_A,
        tokenYMint: MINT_B,
        oracle: ORACLE,
        user: WALLET,
        tokenXProgram: TOKEN_PROGRAM,
        tokenYProgram: TOKEN_PROGRAM,
        eventAuthority: EVENT_AUTH,
        binArrays: [EXTRA_1, EXTRA_2],
        amountIn: 500_000n,
        minOut: 490_000n,
      }),
    },
    {
      name: "Meteora DBC",
      program: METEORA_DBC_PROGRAM,
      ix: buildMeteoraDbcSwapIx({
        ...COMMON_MINTS,
        config: CONFIG,
        pool: POOL,
        userTokenIn: USER_IN,
        userTokenOut: USER_OUT,
        user: WALLET,
        amountIn: 120_000n,
        minOut: 110_000n,
      }),
    },
    {
      name: "Saber",
      program: SABER_PROGRAM,
      ix: buildSaberSwapIx({
        pool: POOL,
        authority: AUTH,
        user: WALLET,
        userSource: USER_IN,
        vaultSource: VAULT_A,
        vaultDestination: VAULT_B,
        userDestination: USER_OUT,
        adminFeeDestination: EXTRA_1,
        amountIn: 1_000_000n,
        minOut: 999_000n,
      }),
    },
    {
      name: "Sanctum Infinity",
      program: SANCTUM_INFINITY_PROGRAM,
      ix: buildSanctumInfinitySwapIx({
        signer: WALLET,
        input: {
          mint: MINT_A,
          index: 0,
          tokenProgram: TOKEN_PROGRAM,
          reserves: VAULT_A,
          userAccount: USER_IN,
          calcProgram: EXTRA_1,
          calcAccounts: [EXTRA_2],
        },
        output: {
          mint: MINT_B,
          index: 1,
          tokenProgram: TOKEN_PROGRAM,
          reserves: VAULT_B,
          userAccount: USER_OUT,
          calcProgram: EXTRA_3,
          calcAccounts: [],
        },
        amountIn: 1_000_000n,
        minOut: 990_000n,
      }),
    },
    {
      name: "Manifest",
      program: MANIFEST_PROGRAM,
      ix: buildManifestSwapIx({
        user: WALLET,
        market: POOL,
        userBaseAccount: USER_IN,
        userQuoteAccount: USER_OUT,
        baseVault: VAULT_A,
        quoteVault: VAULT_B,
        baseIn: true,
        amountIn: 80_000n,
        minOut: 79_000n,
        globalAccounts: { global: EXTRA_1, globalVault: EXTRA_2 },
      }),
    },
    {
      name: "Raydium LaunchLab buy",
      program: RAYDIUM_LAUNCHLAB_PROGRAM,
      ix: buildRaydiumLaunchLabSwapIx({
        ...COMMON_MINTS,
        side: "buy",
        user: WALLET,
        authority: AUTH,
        globalConfig: CONFIG,
        platformConfig: ORACLE,
        pool: POOL,
        userBaseAccount: USER_OUT,
        userQuoteAccount: USER_IN,
        platformFeeVault: EXTRA_1,
        creatorFeeVault: EXTRA_2,
        amountIn: 60_000n,
        minOut: 55_000n,
      }),
    },
    {
      name: "Raydium LaunchLab sell",
      program: RAYDIUM_LAUNCHLAB_PROGRAM,
      ix: buildRaydiumLaunchLabSwapIx({
        ...COMMON_MINTS,
        side: "sell",
        user: WALLET,
        authority: AUTH,
        globalConfig: CONFIG,
        platformConfig: ORACLE,
        pool: POOL,
        userBaseAccount: USER_IN,
        userQuoteAccount: USER_OUT,
        platformFeeVault: EXTRA_1,
        creatorFeeVault: EXTRA_2,
        amountIn: 60_000n,
        minOut: 55_000n,
      }),
    },
  ];
}

describe("swap instruction builders and SwapProgramRule allowlist", () => {
  it("exposes all 22 unique AMM programs with provenance URLs and dates", () => {
    expect(DIRECT_AMM_RULES).toHaveLength(22);
    expect(DIRECT_AMM_VENUES).toHaveLength(22);
    expect(new Set(DIRECT_AMM_RULES.map((r) => r.program)).size).toBe(22);
    for (const rule of DIRECT_AMM_RULES) {
      expect(rule.discriminators.length).toBeGreaterThan(0);
      for (const disc of rule.discriminators) {
        expect(disc.bytes.length).toBeGreaterThan(0);
        expect(disc.source).toMatch(/^https:\/\/.+ \(\d{4}-\d{2}-\d{2}\)$/);
      }
      expect(findAmmRule(rule.program)).toBe(rule);
    }
    expect(findAmmRule(WALLET)).toBeNull();
    expect(findAmmVenue("orca-whirlpool")?.program).toBe(ORCA_WHIRLPOOL_PROGRAM);
  });

  it("matches every built swap instruction against DIRECT_AMM_RULES via checkSwap", () => {
    const accounts: OrderAccounts = {
      wallet: WALLET,
      sell: { mint: mint(MINT_A), program: TOKEN_PROGRAM },
      buy: { mint: mint(MINT_B), program: TOKEN_PROGRAM },
      input: USER_IN,
      output: USER_OUT,
      wsol: null,
      memory: [
        { address: GUARD_0, id: 0, bump: 255 },
        { address: GUARD_1, id: 1, bump: 254 },
      ],
    };

    for (const entry of buildAllSwapInstructions()) {
      expect(entry.ix.programAddress).toBe(entry.program);
      const preState = new Map<Address, AccountInfo | null>();
      for (const a of entry.ix.accounts) {
        if (a.role === "w" || a.role === "ws") preState.set(a.address, null);
      }
      const decodedSwap = {
        kind: "swap" as const,
        program: entry.ix.programAddress,
        data: entry.ix.data,
        accounts: entry.ix.accounts.map((a) => ({
          address: a.address,
          writable: a.role === "w" || a.role === "ws",
          signer: a.role === "rs" || a.role === "ws",
          static: true,
        })),
      };
      const facts = checkSwap(decodedSwap, DIRECT_AMM_RULES, accounts, preState);
      expect(facts.program).toBe(entry.program);

      const tampered = entry.ix.data.slice();
      tampered[0] = ((tampered[0] ?? 0) ^ 0xff) & 0xff;
      let err: unknown = null;
      try {
        checkSwap({ ...decodedSwap, data: tampered }, DIRECT_AMM_RULES, accounts, preState);
      } catch (caught) {
        err = caught;
      }
      expect(reasonOf(err)).toBe("swap_discriminator");
    }
  });

  it("encodes exact little-endian payload bytes and rejects zero/overflow amounts", () => {
    const saber = buildSaberSwapIx({
      pool: POOL,
      authority: AUTH,
      user: WALLET,
      userSource: USER_IN,
      vaultSource: VAULT_A,
      vaultDestination: VAULT_B,
      userDestination: USER_OUT,
      adminFeeDestination: EXTRA_1,
      amountIn: 1_234_567n,
      minOut: 1_200_000n,
    });
    expect(saber.data.length).toBe(17);
    expect(saber.data[0]).toBe(1);
    expect(readU64Le(saber.data, 1)).toBe(1_234_567n);
    expect(readU64Le(saber.data, 9)).toBe(1_200_000n);

    const sanctum = buildSanctumInfinitySwapIx({
      signer: WALLET,
      input: {
        mint: MINT_A,
        index: 3,
        tokenProgram: TOKEN_PROGRAM,
        reserves: VAULT_A,
        userAccount: USER_IN,
        calcProgram: EXTRA_1,
        calcAccounts: [EXTRA_2],
      },
      output: {
        mint: MINT_B,
        index: 7,
        tokenProgram: TOKEN_PROGRAM,
        reserves: VAULT_B,
        userAccount: USER_OUT,
        calcProgram: EXTRA_3,
        calcAccounts: [],
      },
      amountIn: 9_000_000n,
      minOut: 8_950_000n,
    });
    expect(sanctum.data.length).toBe(27);
    expect(sanctum.data[0]).toBe(23);
    expect(sanctum.data[1]).toBe(2);
    expect(sanctum.data[2]).toBe(1);
    expect(readU32Le(sanctum.data, 3)).toBe(3);
    expect(readU32Le(sanctum.data, 7)).toBe(7);
    expect(readU64Le(sanctum.data, 11)).toBe(8_950_000n);
    expect(readU64Le(sanctum.data, 19)).toBe(9_000_000n);

    expect(() =>
      buildSaberSwapIx({
        pool: POOL,
        authority: AUTH,
        user: WALLET,
        userSource: USER_IN,
        vaultSource: VAULT_A,
        vaultDestination: VAULT_B,
        userDestination: USER_OUT,
        adminFeeDestination: EXTRA_1,
        amountIn: 0n,
        minOut: 0n,
      }),
    ).toThrow(RangeError);
    expect(() =>
      buildSaberSwapIx({
        pool: POOL,
        authority: AUTH,
        user: WALLET,
        userSource: USER_IN,
        vaultSource: VAULT_A,
        vaultDestination: VAULT_B,
        userDestination: USER_OUT,
        adminFeeDestination: EXTRA_1,
        amountIn: U64_MAX + 1n,
        minOut: 0n,
      }),
    ).toThrow(RangeError);
  });
});
