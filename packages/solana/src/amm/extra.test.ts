import { type Address, getAddressDecoder, getAddressEncoder } from "@solana/kit";
import { mint } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { TOKEN_PROGRAM } from "../constants";
import type { OrderAccounts } from "../tx/compose";
import { checkSwap } from "../tx/policy/swap";
import { reasonOf } from "../tx/refuse";
import type { AccountInfo, Ix } from "../types";
import {
  buildDooarSwapIx,
  buildMetaDaoSwapIx,
  buildMeteoraDammV1SwapIx,
  buildOmnipairSwapIx,
  buildPumpfunSwapIx,
  DOOAR_POOL_SIZE,
  DOOAR_PROGRAM,
  decodeDooarPool,
  decodeMetaDaoPool,
  decodeMeteoraDammV1Pool,
  decodeOmnipairPool,
  decodePumpfunBondingCurve,
  METADAO_AMM_PROGRAM,
  METADAO_POOL_MIN_SIZE,
  METEORA_DAMM_V1_MIN_SIZE,
  METEORA_DAMM_V1_PROGRAM,
  OMNIPAIR_PROGRAM,
  PUMPFUN_CURVE_MIN_SIZE,
  PUMPFUN_PROGRAM,
  quotePumpfunBondingCurve,
} from "./bonding";
import {
  BYREAL_CLMM_PROGRAM,
  buildByrealClmmSwapIx,
  buildPancakeSwapClmmSwapIx,
  decodeRaydiumClmmPool,
  PANCAKESWAP_CLMM_PROGRAM,
  RAYDIUM_CLMM_POOL_SIZE,
} from "./clmm-extra";
import {
  decodeMeteoraDammV2Pool,
  decodeMeteoraDbcPool,
  decodePumpSwapPool,
  METEORA_DAMM_V2_POOL_SIZE,
  METEORA_DBC_POOL_SIZE,
  PUMPSWAP_POOL_MIN_SIZE,
} from "./decoders-extra";
import { ORDERBOOK_PRICE_SCALE } from "./orderbook";
import { DIRECT_AMM_RULES, DIRECT_AMM_VENUES, findAmmRule, findAmmVenue } from "./registry";
import {
  ARCHER_PROGRAM,
  buildArcherSwapIx,
  buildDeriverseSwapIx,
  buildStakePoolDepositSolIx,
  DERIVERSE_PROGRAM,
  decodeSplStakePool,
  quoteArcherOrderbook,
  quoteStakePoolDepositSol,
  SPL_STAKE_POOL_PROGRAM,
} from "./stake-clob";
import {
  type AmmVenueId,
  concatBytes,
  readU32Le,
  readU64Le,
  U64_MAX,
  writeU64Le,
  writeU128Le,
} from "./types";

const addrDec = getAddressDecoder();
const addrEnc = getAddressEncoder();
const addr = (seed: number): Address => {
  const b = new Uint8Array(32);
  b[0] = (seed >> 8) & 0xff;
  b[1] = seed & 0xff;
  b[31] = 1;
  return addrDec.decode(b);
};
const setAddrs = (b: Uint8Array, offs: readonly number[], vals: readonly Address[]) => {
  for (let i = 0; i < offs.length; i++) b.set(addrEnc.encode(vals[i] as Address), offs[i] ?? 0);
};
const setU64s = (b: Uint8Array, offs: readonly number[], vals: readonly bigint[]) => {
  for (let i = 0; i < offs.length; i++) b.set(writeU64Le(vals[i] ?? 0n), offs[i] ?? 0);
};
const putU16 = (b: Uint8Array, at: number, v: number) =>
  new DataView(b.buffer, b.byteOffset + at, 2).setUint16(0, v, true);
const putI32 = (b: Uint8Array, at: number, v: number) =>
  new DataView(b.buffer, b.byteOffset + at, 4).setInt32(0, v, true);
const putU128 = (b: Uint8Array, at: number, v: bigint) => b.set(writeU128Le(v), at);

type T10<T> = [T, T, T, T, T, T, T, T, T, T];
const mk10 = (base: number) => Array.from({ length: 10 }, (_, i) => addr(base + i)) as T10<Address>;
const [W, UI, UO, P, MA, MB, VA, VB, CFG, ORC] = mk10(200);
const [AUTH, EV, E1, E2, E3, E4, E5, E6, G0, G1] = mk10(210);

function makeStakePoolBytes(withOpts = false, dep: [bigint, bigint] = [5n, 10_000n]) {
  const head = new Uint8Array(346);
  head[0] = 1;
  setAddrs(head, [130, 162, 194], [VA, MA, E1]);
  setU64s(head, [258, 266], [100_000_000_000n, 90_000_000_000n]);
  const opt = withOpts
    ? concatBytes(Uint8Array.from([1]), new Uint8Array(addrEnc.encode(E2)))
    : Uint8Array.from([0]);
  const fut = withOpts
    ? concatBytes(Uint8Array.from([1]), writeU64Le(1000n), writeU64Le(1n))
    : Uint8Array.from([0]);
  const z = Uint8Array.from([0]);
  return concatBytes(
    head,
    fut,
    opt,
    opt,
    new Uint8Array(32),
    fut,
    z,
    opt,
    writeU64Le(dep[1]),
    writeU64Le(dep[0]),
    z,
    opt,
    writeU64Le(10_000n),
    writeU64Le(10n),
  );
}

describe("extra on-chain decoders (CLMM, bonding, stake pool, PumpSwap, DAMM v2, DBC)", () => {
  it("decodes Raydium/PancakeSwap/Byreal CLMM PoolState and fails closed on bad state", () => {
    const buf = new Uint8Array(RAYDIUM_CLMM_POOL_SIZE);
    buf.set([247, 237, 227, 245, 215, 195, 222, 70], 0);
    setAddrs(buf, [9, 73, 105, 137, 169, 201], [CFG, MA, MB, VA, VB, ORC]);
    putU16(buf, 235, 60);
    putU128(buf, 237, 5_000_000_000n);
    putU128(buf, 253, 1n << 64n);
    putI32(buf, 269, -120);
    buf[389] = 1 << 4;

    const ok = decodeRaydiumClmmPool(buf);
    expect(ok).toMatchObject({
      ammConfig: CFG,
      tickSpacing: 60,
      tickCurrent: -120,
      swapsDisabled: true,
    });
    expect(decodeRaydiumClmmPool(buf.subarray(0, 1543))).toBeNull();
    const badDisc = buf.slice();
    badDisc[0] = 0;
    expect(decodeRaydiumClmmPool(badDisc)).toBeNull();
    const badPrice = buf.slice();
    putU128(badPrice, 253, 0n);
    expect(decodeRaydiumClmmPool(badPrice)).toBeNull();
    const sameMint = buf.slice();
    setAddrs(sameMint, [105], [MA]);
    expect(decodeRaydiumClmmPool(sameMint)).toBeNull();
  });

  it("decodes pump.fun, Meteora DAMM v1, DOOAR, MetaDAO, and Omnipair with fail-closed checks", () => {
    const pf = new Uint8Array(PUMPFUN_CURVE_MIN_SIZE);
    pf.set([23, 183, 248, 55, 96, 216, 172, 96], 0);
    setU64s(
      pf,
      [8, 16, 24, 32, 40],
      [
        1_073_000_000_000_000n,
        30_000_000_000n,
        793_100_000_000_000n,
        5_000_000_000n,
        1_000_000_000_000_000n,
      ],
    );
    expect(decodePumpfunBondingCurve(pf)?.virtualSolReserves).toBe(30_000_000_000n);
    const pfBad = pf.slice();
    pfBad[48] = 1;
    expect(decodePumpfunBondingCurve(pfBad)).toBeNull();
    pfBad[48] = 0;
    setU64s(pfBad, [8], [0n]);
    expect(decodePumpfunBondingCurve(pfBad)).toBeNull();
    expect(decodePumpfunBondingCurve(pf.subarray(0, 48))).toBeNull();

    const v1 = new Uint8Array(METEORA_DAMM_V1_MIN_SIZE);
    v1.set([241, 154, 109, 4, 17, 177, 109, 188], 0);
    setAddrs(v1, [40, 72, 104, 136, 168, 200, 234, 266], [MA, MB, VA, VB, E1, E2, E3, E4]);
    v1[233] = 1;
    setU64s(v1, [330, 338], [25n, 10_000n]);
    expect(decodeMeteoraDammV1Pool(v1)?.enabled).toBe(true);
    const v1Bad = v1.slice();
    v1Bad[233] = 2;
    expect(decodeMeteoraDammV1Pool(v1Bad)).toBeNull();
    v1Bad[233] = 1;
    setU64s(v1Bad, [338], [0n]);
    expect(decodeMeteoraDammV1Pool(v1Bad)).toBeNull();

    const dooar = new Uint8Array(DOOAR_POOL_SIZE);
    dooar.set([1, 1, 254], 0);
    setAddrs(dooar, [3, 35, 67, 99, 131, 163, 195], [TOKEN_PROGRAM, VA, VB, E1, MA, MB, E2]);
    setU64s(dooar, [227, 235], [30n, 10_000n]);
    expect(decodeDooarPool(dooar)?.nonce).toBe(254);
    const dooarBad = dooar.slice();
    dooarBad[1] = 0;
    expect(decodeDooarPool(dooarBad)).toBeNull();
    expect(decodeDooarPool(dooar.subarray(0, 323))).toBeNull();

    const md = new Uint8Array(METADAO_POOL_MIN_SIZE);
    md.set([143, 245, 200, 17, 74, 214, 196, 135, 255], 0);
    setAddrs(md, [17, 49, 81], [E1, MA, MB]);
    setU64s(md, [115, 123], [500_000n, 750_000n]);
    expect(decodeMetaDaoPool(md)?.quoteAmount).toBe(750_000n);
    const mdBad = md.slice();
    setU64s(mdBad, [115], [0n]);
    expect(decodeMetaDaoPool(mdBad)).toBeNull();

    const omni = new Uint8Array(149 + 201);
    omni.set([85, 72, 49, 176, 182, 228, 141, 82], 0);
    setAddrs(omni, [8, 40, 72, 104], [MA, MB, E1, E2]);
    putU16(omni, 136, 30);
    omni[146] = 1;
    putU16(omni, 147, 8000);
    setU64s(omni, [149, 157, 165, 173], [1_000_000n, 2_000_000n, 900_000n, 1_800_000n]);
    expect(decodeOmnipairPool(omni)?.swapFeeBps).toBe(30n);
    const omniRo = omni.slice();
    omniRo[149 + 200] = 1;
    expect(decodeOmnipairPool(omniRo)).toBeNull();
  });

  it("decodes SPL Stake Pool, PumpSwap, Meteora DAMM v2, and Meteora DBC pools", () => {
    const sp1 = makeStakePoolBytes();
    expect(decodeSplStakePool(sp1)?.solDepositFee).toEqual({ numerator: 5n, denominator: 10_000n });
    expect(decodeSplStakePool(makeStakePoolBytes(true))?.poolMint).toBe(MA);
    const spBad = sp1.slice();
    spBad[0] = 2;
    expect(decodeSplStakePool(spBad)).toBeNull();
    expect(decodeSplStakePool(makeStakePoolBytes(false, [10_000n, 10_000n]))).toBeNull();
    expect(decodeSplStakePool(sp1.subarray(0, 350))).toBeNull();

    const ps = new Uint8Array(PUMPSWAP_POOL_MIN_SIZE + 16);
    ps.set([241, 154, 109, 4, 17, 177, 109, 188], 0);
    setAddrs(ps, [43, 75, 139, 171, 211], [MA, MB, VA, VB, E1]);
    setU64s(ps, [203], [999_000n]);
    expect(decodePumpSwapPool(ps)?.coinCreator).toBe(E1);
    expect(decodePumpSwapPool(ps.subarray(0, 242))).toBeNull();

    const v2 = new Uint8Array(METEORA_DAMM_V2_POOL_SIZE);
    v2.set([241, 154, 109, 4, 17, 177, 109, 188], 0);
    setAddrs(v2, [168, 200, 232, 264], [MA, MB, VA, VB]);
    putU128(v2, 360, 10_000_000_000n);
    putU128(v2, 456, 1n << 64n);
    v2[481] = 1;
    expect(decodeMeteoraDammV2Pool(v2)?.disabled).toBe(true);
    const v2Bad = v2.slice();
    v2Bad[481] = 3;
    expect(decodeMeteoraDammV2Pool(v2Bad)).toBeNull();
    expect(decodeMeteoraDammV2Pool(v2.subarray(0, 1111))).toBeNull();

    const dbc = new Uint8Array(METEORA_DBC_POOL_SIZE);
    dbc.set([213, 224, 5, 209, 98, 69, 119, 92], 0);
    setAddrs(dbc, [72, 136, 168, 200], [CFG, MA, VA, VB]);
    setU64s(dbc, [232, 240], [800_000_000n, 20_000_000_000n]);
    putU128(dbc, 280, 1n << 64n);
    dbc[305] = 1;
    expect(decodeMeteoraDbcPool(dbc)?.isMigrated).toBe(true);
    const dbcZero = dbc.slice();
    putU128(dbcZero, 280, 0n);
    expect(decodeMeteoraDbcPool(dbcZero)).toBeNull();
    expect(decodeMeteoraDbcPool(dbc.subarray(0, 423))).toBeNull();
  });
});

describe("exact bigint math (pump.fun, SPL stake pool, Archer orderbook)", () => {
  it("quotes pump.fun bonding curve buys/sells and enforces real reserve caps", () => {
    const curve = {
      virtualTokenReserves: 1_000_000_000_000n,
      virtualSolReserves: 30_000_000_000n,
      realTokenReserves: 700_000_000_000n,
      realSolReserves: 5_000_000_000n,
      tokenTotalSupply: 1_000_000_000_000n,
      complete: false,
    };
    const buy = quotePumpfunBondingCurve({
      curve,
      side: "buy",
      amountIn: 1_000_000_000n,
      slippageBps: 50n,
    });
    expect(buy?.feeAmount).toBe(10_000_000n);
    expect(buy?.amountOut).toBe((990_000_000n * 1_000_000_000_000n) / 30_990_000_000n);
    const sell = quotePumpfunBondingCurve({
      curve,
      side: "sell",
      amountIn: 10_000_000_000n,
      slippageBps: 100n,
    });
    expect(sell?.amountOut).toBeGreaterThan(0n);
    expect(
      quotePumpfunBondingCurve({
        curve: { ...curve, complete: true },
        side: "buy",
        amountIn: 1_000_000_000n,
        slippageBps: 50n,
      }),
    ).toBeNull();
    expect(
      quotePumpfunBondingCurve({
        curve: { ...curve, realSolReserves: 1_000n },
        side: "sell",
        amountIn: 10_000_000_000n,
        slippageBps: 50n,
      }),
    ).toBeNull();
  });

  it("quotes SPL Stake Pool SOL deposit and Archer L2 orderbook", () => {
    const q = quoteStakePoolDepositSol({
      lamportsIn: 10_000_000_000n,
      totalLamports: 100_000_000_000n,
      poolTokenSupply: 90_000_000_000n,
      solDepositFee: { numerator: 5n, denominator: 10_000n },
      slippageBps: 20n,
    });
    expect(q?.feeAmount).toBe(4_500_000n);
    expect(q?.amountOut).toBe(8_995_500_000n);
    expect(q?.minOut).toBe((8_995_500_000n * 9_980n) / 10_000n);
    const base = {
      lamportsIn: 1_000_000_000n,
      totalLamports: 10_000_000_000n,
      poolTokenSupply: 10_000_000_000n,
      solDepositFee: { numerator: 0n, denominator: 0n },
      slippageBps: 0n,
    };
    expect(quoteStakePoolDepositSol(base)?.amountOut).toBe(1_000_000_000n);
    expect(quoteStakePoolDepositSol({ ...base, totalLamports: 0n })).toBeNull();
    expect(quoteStakePoolDepositSol({ ...base, poolTokenSupply: 0n })).toBeNull();

    const ob = quoteArcherOrderbook({
      amountIn: 500_000n,
      baseIn: true,
      levels: [{ priceE18: 2n * ORDERBOOK_PRICE_SCALE, baseSize: 1_000_000n }],
      slippageBps: 10n,
      takerFeeBps: 5n,
    });
    expect(ob?.amountOut).toBe(999_500n);
    expect(ob?.feeAmount).toBe(500n);
  });
});

describe("all 22 venues registry and new swap instruction builders", () => {
  it("verifies DIRECT_AMM_VENUES and DIRECT_AMM_RULES cover all 22 unique venues & programs", () => {
    const all22 =
      "raydium-cpmm,raydium-amm-v4,pumpswap,meteora-damm-v2,meteora-damm-v1,dooar,omnipair,orca-whirlpool,raydium-clmm,pancakeswap,byreal,meteora-dlmm,meteora-dbc,pumpfun,metadao,saber,sanctum,sanctum-infinity,manifest,archer,deriverse,raydium-launchlab".split(
        ",",
      ) as AmmVenueId[];
    expect(DIRECT_AMM_VENUES).toHaveLength(22);
    expect(DIRECT_AMM_RULES).toHaveLength(22);
    expect(new Set(DIRECT_AMM_VENUES.map((v) => v.venue)).size).toBe(22);
    expect(new Set(DIRECT_AMM_RULES.map((r) => r.program)).size).toBe(22);
    for (const v of all22) {
      const meta = findAmmVenue(v);
      expect(meta?.source).toMatch(/^https:\/\/.+ \(\d{4}-\d{2}-\d{2}\)$/);
      expect(meta ? findAmmRule(meta.program) : null).not.toBeNull();
    }
  });

  it("validates every new swap instruction builder against DIRECT_AMM_RULES via checkSwap", () => {
    const groups = [
      [W, "user,taker,fundingAccount"],
      [P, "pool,amm,pair,stakePool,market,instrument,bondingCurve"],
      [CFG, "ammConfig,global,rateModel,rootState"],
      [AUTH, "authority,withdrawAuthority,futarchyAuthority"],
      [EV, "eventAuthority"],
      [ORC, "observation,protocolTokenFee"],
      [UI, "userTokenIn,userSource,userSourceToken,userBaseAccount,takerBaseAccount"],
      [
        UO,
        "userTokenOut,userDestination,userDestinationToken,userQuoteAccount,takerQuoteAccount,associatedUser,destinationPoolAccount",
      ],
      [VA, "vaultIn,vaultSource,vaultBase,baseVault,aVault,reserveStake,associatedBondingCurve"],
      [VB, "vaultOut,vaultDestination,vaultQuote,quoteVault,bVault"],
      [MA, "mintIn,mint,baseMint"],
      [MB, "mintOut,quoteMint,poolMint"],
      [E1, "bitmapExtension,feeRecipient,aTokenVault,managerFeeAccount,builderFeeWallet,bids"],
      [E2, "creatorVault,bTokenVault,feeAccount,referralFeeAccount,asks"],
      [E3, "aVaultLpMint"],
      [E4, "bVaultLpMint"],
      [E5, "aVaultLp"],
      [E6, "bVaultLp"],
    ] as const;
    type Split<S extends string> = S extends `${infer H},${infer T}` ? H | Split<T> : S;
    type SharedAddrs = Record<Split<(typeof groups)[number][1]>, Address>;
    const map = Object.fromEntries(
      groups.flatMap(([a, ks]) => ks.split(",").map((k) => [k, a])),
    ) as SharedAddrs;
    const shared = {
      ...map,
      tickArrays: [E2, E3] as readonly Address[],
      makerBooks: [E2, E3] as readonly Address[],
      amountIn: 100_000n,
      minOut: 95_000n,
    };
    const built: [Address, Ix][] = [
      [PANCAKESWAP_CLMM_PROGRAM, buildPancakeSwapClmmSwapIx(shared)],
      [BYREAL_CLMM_PROGRAM, buildByrealClmmSwapIx(shared)],
      [
        PUMPFUN_PROGRAM,
        buildPumpfunSwapIx({ ...shared, side: "buy", amount: 1_000_000n, limitSol: 500_000n }),
      ],
      [
        PUMPFUN_PROGRAM,
        buildPumpfunSwapIx({ ...shared, side: "sell", amount: 1_000_000n, limitSol: 0n }),
      ],
      [METEORA_DAMM_V1_PROGRAM, buildMeteoraDammV1SwapIx(shared)],
      [DOOAR_PROGRAM, buildDooarSwapIx(shared)],
      [METADAO_AMM_PROGRAM, buildMetaDaoSwapIx({ ...shared, side: "buy" })],
      [OMNIPAIR_PROGRAM, buildOmnipairSwapIx(shared)],
      [
        SPL_STAKE_POOL_PROGRAM,
        buildStakePoolDepositSolIx({ ...shared, lamportsIn: 1_000_000_000n }),
      ],
      [
        ARCHER_PROGRAM,
        buildArcherSwapIx({
          ...shared,
          side: "ask",
          amountIn: 500_000n,
          minOut: 490_000n,
          builderFeePpm: 100,
        }),
      ],
      [
        DERIVERSE_PROGRAM,
        buildDeriverseSwapIx({
          ...shared,
          instrId: 7,
          baseIn: true,
          amountIn: 250_000n,
          minOut: 240_000n,
        }),
      ],
    ];
    const accounts: OrderAccounts = {
      wallet: W,
      sell: { mint: mint(MA), program: TOKEN_PROGRAM },
      buy: { mint: mint(MB), program: TOKEN_PROGRAM },
      input: UI,
      output: UO,
      wsol: null,
      memory: [
        { address: G0, id: 0, bump: 255 },
        { address: G1, id: 1, bump: 254 },
      ],
    };
    for (const [program, ix] of built) {
      expect(ix.programAddress).toBe(program);
      const pre = new Map<Address, AccountInfo | null>();
      for (const a of ix.accounts) if (a.role === "w" || a.role === "ws") pre.set(a.address, null);
      const decoded = {
        kind: "swap" as const,
        program: ix.programAddress,
        data: ix.data,
        accounts: ix.accounts.map((a) => ({
          address: a.address,
          writable: a.role === "w" || a.role === "ws",
          signer: a.role === "rs" || a.role === "ws",
          static: true,
        })),
      };
      expect(checkSwap(decoded, DIRECT_AMM_RULES, accounts, pre).program).toBe(program);
      const bad = ix.data.slice();
      bad[0] = ((bad[0] ?? 0) ^ 0xff) & 0xff;
      let err: unknown = null;
      try {
        checkSwap({ ...decoded, data: bad }, DIRECT_AMM_RULES, accounts, pre);
      } catch (c) {
        err = c;
      }
      expect(reasonOf(err)).toBe("swap_discriminator");
    }
    const archerIx = built[9]?.[1];
    expect(archerIx?.data.length).toBe(23);
    expect(readU64Le(archerIx?.data ?? new Uint8Array(), 1)).toBe(500_000n);
    expect(readU32Le(archerIx?.data ?? new Uint8Array(), 19)).toBe(100);
    const drvIx = built[10]?.[1];
    expect(drvIx?.data.length).toBe(32);
    expect(readU32Le(drvIx?.data ?? new Uint8Array(), 4)).toBe(7);
    expect(readU64Le(drvIx?.data ?? new Uint8Array(), 16)).toBe(250_000n);
    expect(() =>
      buildDeriverseSwapIx({ ...shared, instrId: 1, baseIn: true, amountIn: U64_MAX, minOut: 0n }),
    ).toThrow(RangeError);
  });
});
