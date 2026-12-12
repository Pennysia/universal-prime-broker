import { type Address, address, getAddressEncoder } from "@solana/kit";
import { lamports, mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { RAYDIUM_CPMM_PROGRAM } from "@upb/solana/amm/cpmm";
import { RAYDIUM_CPMM_POOL_SIZE } from "@upb/solana/amm/decoders";
import { SABER_POOL_SIZE } from "@upb/solana/amm/decoders-market";
import { SABER_PROGRAM } from "@upb/solana/amm/stableswap";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import type { AccountInfo, Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import type { ProviderContext } from "../types";
import { DIRECT_AMM_ENTRY } from "./entry";
import { DIRECT_AMM_POOLS, type DirectAmmPoolSpec, findDirectPools } from "./pools";
import { createDirectAmmProvider } from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const WIF = mint("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");

const POOL_1 = address("47hq28mcL7q5GhBg7epyGF2dnuJd4MKFt8QhT7CzYUp4");
const POOL_2 = address("7JuwJuNU88gurFnyWeiyGKbFmExMWcmRZntn9imEzdny");
const SABER_POOL = address("YAkoNb6HKmSxQN9L8hiBE5tPJRsniSSMzND1boHmZxe");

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

function writeAddr(buf: Uint8Array, offset: number, addr: Address): void {
  buf.set(encAddr.encode(addr), offset);
}

function writeU64(buf: Uint8Array, offset: number, value: bigint): void {
  new DataView(buf.buffer, buf.byteOffset + offset, 8).setBigUint64(0, value, true);
}

function encodeCpmmPool(p: {
  addr: Address;
  vault0: Address;
  vault1: Address;
  mint0: Address;
  mint1: Address;
  paused?: boolean;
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
  data[329] = p.paused ? 4 : 0;
  return {
    address: p.addr,
    lamports: lamports(1_000_000n),
    owner: RAYDIUM_CPMM_PROGRAM,
    executable: false,
    space: BigInt(data.length),
    data,
  };
}

function encodeSaberPool(p: {
  addr: Address;
  reservesA: Address;
  reservesB: Address;
  mintA: Address;
  mintB: Address;
}): AccountInfo {
  const data = new Uint8Array(SABER_POOL_SIZE);
  data[0] = 1; // isInitialized
  data[1] = 0; // not paused
  data[2] = 255; // nonce
  writeU64(data, 3, 100n); // initialAmp
  writeU64(data, 11, 100n); // targetAmp
  writeAddr(data, 107, p.reservesA);
  writeAddr(data, 139, p.reservesB);
  writeAddr(data, 203, p.mintA);
  writeAddr(data, 235, p.mintB);
  writeAddr(data, 267, ADMIN_A);
  writeAddr(data, 299, ADMIN_B);
  writeU64(data, 363, 4n); // tradeFeeNumerator
  writeU64(data, 371, 10_000n); // tradeFeeDenominator
  return {
    address: p.addr,
    lamports: lamports(1_000_000n),
    owner: SABER_PROGRAM,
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

function makeCtx(): ProviderContext {
  return {
    fetch: () => {
      throw new Error("direct_amm must never call HTTP fetch");
    },
    clock: fixedClock(1_797_100_000_000),
    log: captureLog(),
    signal: new AbortController().signal,
  };
}

describe("createDirectAmmProvider", () => {
  it("quotes across multiple pools, picks highest output, and builds a valid Raydium CPMM swap ix", async () => {
    const testPools: DirectAmmPoolSpec[] = [
      {
        poolAddress: POOL_1,
        venue: "raydium-cpmm",
        label: "Raydium CPMM Thin",
        mintA: SOL,
        mintB: USDC,
        feeNum: 3_000n,
        feeDenom: 1_000_000n,
      },
      {
        poolAddress: POOL_2,
        venue: "raydium-cpmm",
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
      // Thin pool: 100 SOL / 15,000 USDC
      [VAULT_1A, encodeSplVault(VAULT_1A, 100_000_000_000n)],
      [VAULT_1B, encodeSplVault(VAULT_1B, 15_000_000_000n)],
      // Deep pool: 10,000 SOL / 1,550,000 USDC (better rate + lower fee)
      [VAULT_2A, encodeSplVault(VAULT_2A, 10_000_000_000_000n)],
      [VAULT_2B, encodeSplVault(VAULT_2B, 1_550_000_000_000n)],
    ]);

    const rpc: Pick<Rpc, "getMultipleAccounts"> = {
      getMultipleAccounts: async (addrs) => addrs.map((a) => accounts.get(a) ?? null),
    };
    const provider = createDirectAmmProvider({ rpc, pools: testPools });
    const req: QuoteRequest = {
      sell: SOL,
      buy: USDC,
      amount: raw(1_000_000_000n),
      slippageBps: 50,
      taker: null,
    };

    const quoted = await provider.quote(req, makeCtx());
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote.provider).toBe("direct_amm");
    expect(quoted.quote.route[0]?.venue).toBe("Raydium CPMM Deep");
    expect(quoted.quote.out).toBeGreaterThan(154_000_000n);

    const built = await provider.build(quoted.quote, TAKER, makeCtx());
    if (!built.ok) throw new Error(built.status);
    const acc = await takerAccounts(TAKER, SOL, USDC);
    expect(built.parts.swap.programAddress).toBe(RAYDIUM_CPMM_PROGRAM);
    expect(built.parts.lookupTables).toEqual([]);
    expect(built.parts.sourceAccount).toBe(acc?.source);
    expect(built.parts.destinationAccount).toBe(acc?.destination);

    // Refuses build when live vault reserves deteriorate beyond slippage floor (worse_than_shown).
    accounts.set(VAULT_2B, encodeSplVault(VAULT_2B, 1_200_000_000_000n));
    expect(await provider.build(quoted.quote, TAKER, makeCtx())).toEqual({
      ok: false,
      status: "no_route",
    });
  });

  it("quotes Saber StableSwap pools and fails closed on unmapped pairs or RPC errors", async () => {
    expect(findDirectPools(SOL, USDC, DIRECT_AMM_POOLS).length).toBeGreaterThanOrEqual(1);
    expect(findDirectPools(WIF, BONK, DIRECT_AMM_POOLS)).toEqual([]);

    const accounts = new Map<Address, AccountInfo>([
      [
        SABER_POOL,
        encodeSaberPool({
          addr: SABER_POOL,
          reservesA: SABER_VA,
          reservesB: SABER_VB,
          mintA: address(USDC),
          mintB: address(USDT),
        }),
      ],
      [SABER_VA, encodeSplVault(SABER_VA, 5_000_000_000_000n)],
      [SABER_VB, encodeSplVault(SABER_VB, 5_000_000_000_000n)],
    ]);
    const rpc: Pick<Rpc, "getMultipleAccounts"> = {
      getMultipleAccounts: async (addrs) => addrs.map((a) => accounts.get(a) ?? null),
    };
    const provider = createDirectAmmProvider({ rpc });

    const stableQuote = await provider.quote(
      { sell: USDC, buy: USDT, amount: raw(100_000_000n), slippageBps: 50, taker: null },
      makeCtx(),
    );
    if (!stableQuote.ok) throw new Error(stableQuote.status);
    expect(stableQuote.quote.route[0]?.venue).toContain("Saber");
    expect(stableQuote.quote.out).toBeGreaterThan(99_900_000n);

    const stableBuilt = await provider.build(stableQuote.quote, TAKER, makeCtx());
    if (!stableBuilt.ok) throw new Error(stableBuilt.status);
    expect(stableBuilt.parts.swap.programAddress).toBe(SABER_PROGRAM);
    expect(stableBuilt.parts.lookupTables).toEqual([]);

    // Unmapped pair -> no_route without calling RPC.
    const noRoute = await provider.quote(
      { sell: WIF, buy: BONK, amount: raw(1_000_000n), slippageBps: 50, taker: null },
      makeCtx(),
    );
    expect(noRoute).toEqual({ ok: false, status: "no_route" });

    // RPC error -> unavailable (fail closed).
    const broken = createDirectAmmProvider({
      rpc: {
        getMultipleAccounts: async () => {
          throw new Error("rpc down");
        },
      },
    });
    expect(
      await broken.quote(
        { sell: SOL, buy: USDC, amount: raw(1_000_000n), slippageBps: 50, taker: null },
        makeCtx(),
      ),
    ).toEqual({ ok: false, status: "unavailable" });
  });

  it("exposes DIRECT_AMM_ENTRY as keyless on-chain amm provider", () => {
    expect(DIRECT_AMM_ENTRY.id).toBe("direct_amm");
    expect(DIRECT_AMM_ENTRY.key).toBe("none");
    const created = DIRECT_AMM_ENTRY.create(null, {
      clock: fixedClock(),
      timers: null,
      rpc: { getMultipleAccounts: async () => [] } as unknown as Rpc,
    });
    expect(created.id).toBe("direct_amm");
    expect(created.kind).toBe("amm");
    expect(created.needsKey).toBe(false);
  });
});
