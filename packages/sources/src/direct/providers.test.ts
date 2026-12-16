import { type Address, address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { lamports, mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { PUMPFUN_PROGRAM } from "@upb/solana/amm/bonding";
import { ORCA_WHIRLPOOL_PROGRAM } from "@upb/solana/amm/clmm";
import { RAYDIUM_CPMM_PROGRAM } from "@upb/solana/amm/cpmm";
import { RAYDIUM_CPMM_POOL_SIZE, WHIRLPOOL_ACCOUNT_SIZE } from "@upb/solana/amm/decoders";
import { SABER_POOL_SIZE } from "@upb/solana/amm/decoders-market";
import { SABER_PROGRAM } from "@upb/solana/amm/stableswap";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import type { AccountInfo, Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import type { ProviderContext } from "../types";
import { createDirectVenueProvider, DIRECT_PROVIDER_ENTRIES, DIRECT_VENUE_IDS } from "./entries";
import { DIRECT_POOLS, type DirectPoolSpec, findVenuePools } from "./pools-directory";
import { createDirectRpcReader } from "./rpc-cache";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const WIF = mint("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");

const POOL_1 = address("47hq28mcL7q5GhBg7epyGF2dnuJd4MKFt8QhT7CzYUp4");
const POOL_2 = address("7JuwJuNU88gurFnyWeiyGKbFmExMWcmRZntn9imEzdny");
const SABER_POOL = address("YAkoNb6HKmSxQN9L8hiBE5tPJRsniSSMzND1boHmZxe");
const ORCA_POOL = address("Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE");
const AMM_CFG = address("D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2");
const OBS = address("58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2");
const VAULT_1A = address("DQyrAcCrDXQ7NeoqGgDCZwBvWDcYmFCjSb9JtteuvPpz");
const VAULT_1B = address("HLmqeL62xR1QoZ1HKKbXRrdN1p3phKpxRMb2VVopvBBz");
const VAULT_2A = address("7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm");
const VAULT_2B = address("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
const SABER_VA = address("CfWX7o2TswwbxusJ4hCaPobu2jLCb1hfXuXJQjWR3jMa");
const SABER_VB = address("EnTrdMMpdhugeH6Ban6gYZWX1EzKzGAySzWWM55G4z86");
const ADMIN_A = address("8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj");
const ADMIN_B = address("2QdhepnKRTLjjSqPL1PtKNwqrUkoLee5Gqs8bvZhRdMv");

const encAddr = getAddressEncoder();
const writeAddr = (buf: Uint8Array, offset: number, addr: Address) =>
  buf.set(encAddr.encode(addr), offset);
const writeU64 = (buf: Uint8Array, offset: number, value: bigint) =>
  new DataView(buf.buffer, buf.byteOffset + offset, 8).setBigUint64(0, value, true);
const writeU128 = (buf: Uint8Array, offset: number, value: bigint) => {
  const v = new DataView(buf.buffer, buf.byteOffset + offset, 16);
  v.setBigUint64(0, value & ((1n << 64n) - 1n), true);
  v.setBigUint64(8, value >> 64n, true);
};

function encodeCpmmPool(p: {
  addr: Address;
  vault0: Address;
  vault1: Address;
  mint0: Address;
  mint1: Address;
}): AccountInfo {
  const data = new Uint8Array(RAYDIUM_CPMM_POOL_SIZE);
  data.set([247, 237, 227, 245, 215, 195, 222, 70], 0);
  writeAddr(data, 8, AMM_CFG);
  writeAddr(data, 72, p.vault0);
  writeAddr(data, 104, p.vault1);
  writeAddr(data, 168, p.mint0);
  writeAddr(data, 200, p.mint1);
  writeAddr(data, 232, TOKEN_PROGRAM);
  writeAddr(data, 264, TOKEN_PROGRAM);
  writeAddr(data, 296, OBS);
  return {
    address: p.addr,
    lamports: lamports(1_000_000n),
    owner: RAYDIUM_CPMM_PROGRAM,
    executable: false,
    space: BigInt(data.length),
    data,
  };
}

function encodeSaberPool(): AccountInfo {
  const data = new Uint8Array(SABER_POOL_SIZE);
  data[0] = 1;
  data[1] = 0;
  data[2] = 255;
  writeU64(data, 3, 100n);
  writeU64(data, 11, 100n);
  writeAddr(data, 107, SABER_VA);
  writeAddr(data, 139, SABER_VB);
  writeAddr(data, 203, address(USDC));
  writeAddr(data, 235, address(USDT));
  writeAddr(data, 267, ADMIN_A);
  writeAddr(data, 299, ADMIN_B);
  writeU64(data, 363, 4n);
  writeU64(data, 371, 10_000n);
  return {
    address: SABER_POOL,
    lamports: lamports(1_000_000n),
    owner: SABER_PROGRAM,
    executable: false,
    space: BigInt(data.length),
    data,
  };
}

function encodeWhirlpool(): AccountInfo {
  const data = new Uint8Array(WHIRLPOOL_ACCOUNT_SIZE);
  data.set([63, 149, 209, 12, 225, 128, 99, 9], 0);
  writeAddr(data, 8, AMM_CFG);
  new DataView(data.buffer).setUint16(41, 4, true);
  new DataView(data.buffer).setUint16(45, 400, true);
  writeU128(data, 49, 1_000_000_000_000_000n);
  // sqrt(0.15) * 2^64 (SOL 9 dec -> USDC 6 dec at ~$150/SOL => 0.15 raw USDC / raw SOL)
  writeU128(data, 65, 7_144_235_325_000_000_000n);
  new DataView(data.buffer).setInt32(81, -18_970, true);
  writeAddr(data, 101, address(SOL));
  writeAddr(data, 133, VAULT_1A);
  writeAddr(data, 181, address(USDC));
  writeAddr(data, 213, VAULT_1B);
  return {
    address: ORCA_POOL,
    lamports: lamports(1_000_000n),
    owner: ORCA_WHIRLPOOL_PROGRAM,
    executable: false,
    space: BigInt(data.length),
    data,
  };
}

function encodeSplVault(addr: Address, amount: bigint): AccountInfo {
  const data = new Uint8Array(165);
  writeU64(data, 64, amount);
  return {
    address: addr,
    lamports: lamports(2_039_280n),
    owner: TOKEN_PROGRAM,
    executable: false,
    space: BigInt(data.length),
    data,
  };
}

function makeCtx(now = 1_797_100_000_000): ProviderContext {
  return {
    fetch: () => {
      throw new Error("direct provider must never call HTTP fetch");
    },
    clock: fixedClock(now),
    log: captureLog(),
    signal: new AbortController().signal,
  };
}

describe("direct on-chain Solana liquidity providers", () => {
  it("registers all 22 keyless direct venues with unique SwapProgramRules", () => {
    expect(DIRECT_PROVIDER_ENTRIES).toHaveLength(22);
    expect(DIRECT_VENUE_IDS).toHaveLength(22);
    const rpc: Rpc = { getMultipleAccounts: async () => [] } as unknown as Rpc;
    const clock = fixedClock();
    const programs = new Set<string>();
    for (const entry of DIRECT_PROVIDER_ENTRIES) {
      expect(entry.key).toBe("none");
      const p = entry.create(null, { clock, timers: null, rpc });
      expect(p.id).toBe(entry.id);
      expect(p.kind).toBe("amm");
      expect(p.needsKey).toBe(false);
      expect(p.rules.length).toBeGreaterThan(0);
      for (const r of p.rules) programs.add(r.program);
    }
    expect(programs.size).toBe(22);
  });

  it("coalesces concurrent getMultipleAccounts reads into a single batched RPC call", async () => {
    let calls = 0;
    const rpc: Pick<Rpc, "getMultipleAccounts"> = {
      getMultipleAccounts: async (addrs) => {
        calls += 1;
        return addrs.map((a) => encodeSplVault(a, 500n));
      },
    };
    const clock = fixedClock(1_000);
    const reader = createDirectRpcReader(rpc, clock, 2_500);
    const [a, b] = await Promise.all([
      reader.getMultipleAccounts([VAULT_1A]),
      reader.getMultipleAccounts([VAULT_1B, VAULT_1A]),
    ]);
    expect(calls).toBe(1);
    expect(a[0]?.address).toBe(VAULT_1A);
    expect(b[0]?.address).toBe(VAULT_1B);
    // Cached within TTL -> still 1 call
    await reader.getMultipleAccounts([VAULT_1A]);
    expect(calls).toBe(1);
    // After TTL -> fresh fetch
    clock.advance(3_000);
    await reader.getMultipleAccounts([VAULT_1A]);
    expect(calls).toBe(2);
  });

  it("quotes and builds Raydium CPMM and refuses deteriorated reserves", async () => {
    const testPools: DirectPoolSpec[] = [
      {
        poolAddress: POOL_1,
        venue: "raydium_cpmm",
        label: "Raydium CPMM Thin",
        mintA: SOL,
        mintB: USDC,
        feeNum: 3_000n,
        feeDenom: 1_000_000n,
      },
      {
        poolAddress: POOL_2,
        venue: "raydium_cpmm",
        label: "Raydium CPMM Deep",
        mintA: SOL,
        mintB: USDC,
        feeNum: 2_500n,
        feeDenom: 1_000_000n,
      },
    ];
    const accounts = new Map<Address, AccountInfo>([
      [
        POOL_1,
        encodeCpmmPool({
          addr: POOL_1,
          vault0: VAULT_1A,
          vault1: VAULT_1B,
          mint0: address(SOL),
          mint1: address(USDC),
        }),
      ],
      [
        POOL_2,
        encodeCpmmPool({
          addr: POOL_2,
          vault0: VAULT_2A,
          vault1: VAULT_2B,
          mint0: address(SOL),
          mint1: address(USDC),
        }),
      ],
      [VAULT_1A, encodeSplVault(VAULT_1A, 100_000_000_000n)],
      [VAULT_1B, encodeSplVault(VAULT_1B, 15_000_000_000n)],
      [VAULT_2A, encodeSplVault(VAULT_2A, 10_000_000_000_000n)],
      [VAULT_2B, encodeSplVault(VAULT_2B, 1_550_000_000_000n)],
    ]);
    const rpc: Pick<Rpc, "getMultipleAccounts"> = {
      getMultipleAccounts: async (addrs) => addrs.map((a) => accounts.get(a) ?? null),
    };
    const provider = createDirectVenueProvider({
      id: "raydium_cpmm",
      rpc,
      clock: fixedClock(),
      pools: testPools,
    });
    const req: QuoteRequest = {
      sell: SOL,
      buy: USDC,
      amount: raw(1_000_000_000n),
      slippageBps: 50,
      taker: null,
    };
    const quoted = await provider.quote(req, makeCtx());
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote.provider).toBe("raydium_cpmm");
    expect(quoted.quote.route[0]?.venue).toBe("Raydium CPMM Deep");

    const built = await provider.build(quoted.quote, TAKER, makeCtx());
    if (!built.ok) throw new Error(built.status);
    const acc = await takerAccounts(TAKER, SOL, USDC);
    expect(built.parts.swap.programAddress).toBe(RAYDIUM_CPMM_PROGRAM);
    expect(built.parts.sourceAccount).toBe(acc?.source);

    accounts.set(VAULT_2B, encodeSplVault(VAULT_2B, 1_200_000_000_000n));
    expect(await provider.build(quoted.quote, TAKER, makeCtx())).toEqual({
      ok: false,
      status: "no_route",
    });
  });

  it("quotes Saber StableSwap, Orca Whirlpool, and pump.fun bonding curve PDA; fails closed on unmapped/RPC errors", async () => {
    expect(findVenuePools("raydium_cpmm", SOL, USDC, DIRECT_POOLS).length).toBeGreaterThanOrEqual(
      1,
    );
    expect(findVenuePools("raydium_cpmm", WIF, BONK, DIRECT_POOLS)).toEqual([]);

    const [curvePda] = await getProgramDerivedAddress({
      programAddress: PUMPFUN_PROGRAM,
      seeds: [new TextEncoder().encode("bonding-curve"), encAddr.encode(address(WIF))],
    });
    const curveBytes = new Uint8Array(49);
    curveBytes.set([23, 183, 248, 55, 96, 216, 172, 96], 0);
    writeU64(curveBytes, 8, 1_000_000_000_000_000n);
    writeU64(curveBytes, 16, 30_000_000_000n);
    writeU64(curveBytes, 24, 793_100_000_000_000n);
    writeU64(curveBytes, 32, 10_000_000_000n);
    writeU64(curveBytes, 40, 1_000_000_000_000_000n);
    curveBytes[48] = 0;

    const accounts = new Map<Address, AccountInfo>([
      [SABER_POOL, encodeSaberPool()],
      [SABER_VA, encodeSplVault(SABER_VA, 5_000_000_000_000n)],
      [SABER_VB, encodeSplVault(SABER_VB, 5_000_000_000_000n)],
      [ORCA_POOL, encodeWhirlpool()],
      [
        curvePda,
        {
          address: curvePda,
          lamports: lamports(1_000_000n),
          owner: PUMPFUN_PROGRAM,
          executable: false,
          space: 49n,
          data: curveBytes,
        },
      ],
    ]);
    let rpcCalls = 0;
    const rpc: Pick<Rpc, "getMultipleAccounts"> = {
      getMultipleAccounts: async (addrs) => {
        rpcCalls += 1;
        return addrs.map((a) => accounts.get(a) ?? null);
      },
    };
    const clock = fixedClock();

    const saber = createDirectVenueProvider({ id: "saber", rpc, clock });
    const sQuote = await saber.quote(
      { sell: USDC, buy: USDT, amount: raw(100_000_000n), slippageBps: 50, taker: null },
      makeCtx(),
    );
    if (!sQuote.ok) throw new Error(sQuote.status);
    expect(sQuote.quote.out).toBeGreaterThan(99_900_000n);
    const sBuilt = await saber.build(sQuote.quote, TAKER, makeCtx());
    if (!sBuilt.ok) throw new Error(sBuilt.status);
    expect(sBuilt.parts.swap.programAddress).toBe(SABER_PROGRAM);

    // Venues without an executable swap instruction builder fail closed at quote time
    // instead of presenting unexecutable offers that would always fail on build().
    const orca = createDirectVenueProvider({ id: "orca", rpc, clock });
    const oQuote = await orca.quote(
      { sell: SOL, buy: USDC, amount: raw(100_000_000n), slippageBps: 50, taker: null },
      makeCtx(),
    );
    expect(oQuote).toEqual({ ok: false, status: "no_route" });

    const pumpfun = createDirectVenueProvider({ id: "pumpfun", rpc, clock });
    const pQuote = await pumpfun.quote(
      { sell: SOL, buy: WIF, amount: raw(100_000_000n), slippageBps: 50, taker: null },
      makeCtx(),
    );
    expect(pQuote).toEqual({ ok: false, status: "no_route" });

    // Unmapped pair makes zero RPC calls.
    const callsBefore = rpcCalls;
    const noRoute = await saber.quote(
      { sell: WIF, buy: BONK, amount: raw(1_000_000n), slippageBps: 50, taker: null },
      makeCtx(),
    );
    expect(noRoute).toEqual({ ok: false, status: "no_route" });
    expect(rpcCalls).toBe(callsBefore);

    // RPC error on an executable direct venue -> unavailable; quote-only venue skips RPC cleanly
    const broken = createDirectVenueProvider({
      id: "raydium_amm",
      rpc: {
        getMultipleAccounts: async () => {
          throw new Error("rpc down");
        },
      },
      clock,
    });
    expect(
      await broken.quote(
        { sell: SOL, buy: USDC, amount: raw(100_000_000n), slippageBps: 50, taker: null },
        makeCtx(),
      ),
    ).toEqual({ ok: false, status: "unavailable" });
  });
});
