import { type Address, getAddressDecoder, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import {
  DLMM_PAIR_SIZE,
  decodeDlmmPairHeader,
  decodeRaydiumAmmV4Pool,
  decodeRaydiumCpmmPool,
  decodeWhirlpoolPool,
  RAYDIUM_AMM_V4_POOL_SIZE,
  RAYDIUM_CPMM_POOL_SIZE,
  WHIRLPOOL_ACCOUNT_SIZE,
} from "./decoders";
import {
  decodeLaunchLabPool,
  decodeManifestHeader,
  decodeSaberPool,
  LAUNCHLAB_POOL_SIZE,
  MANIFEST_HEADER_SIZE,
  MANIFEST_MARKET_DISCRIMINANT,
  SABER_POOL_SIZE,
} from "./decoders-market";
import {
  readAddress,
  readI32Le,
  readI64Le,
  readU8,
  readU16Le,
  readU32Le,
  readU64Le,
  readU128Le,
  U64_MAX,
  U128_MAX,
  writeU32Le,
  writeU64Le,
  writeU128Le,
} from "./types";

const addrDecoder = getAddressDecoder();
const addrEncoder = getAddressEncoder();

function makeAddr(seed: number): Address {
  const bytes = new Uint8Array(32);
  bytes[0] = (seed >> 8) & 0xff;
  bytes[1] = seed & 0xff;
  bytes[31] = 1;
  return addrDecoder.decode(bytes);
}

const putAddr = (buf: Uint8Array, at: number, a: Address) => buf.set(addrEncoder.encode(a), at);
const putU16 = (buf: Uint8Array, at: number, v: number) =>
  new DataView(buf.buffer, buf.byteOffset + at, 2).setUint16(0, v, true);
const putI32 = (buf: Uint8Array, at: number, v: number) =>
  new DataView(buf.buffer, buf.byteOffset + at, 4).setInt32(0, v, true);
const putU64 = (buf: Uint8Array, at: number, v: bigint) => buf.set(writeU64Le(v), at);
const putI64 = (buf: Uint8Array, at: number, v: bigint) =>
  new DataView(buf.buffer, buf.byteOffset + at, 8).setBigInt64(0, v, true);
const putU128 = (buf: Uint8Array, at: number, v: bigint) => buf.set(writeU128Le(v), at);

const A = Array.from({ length: 12 }, (_, i) => makeAddr(i + 50));
const MINT_A = A[0] as Address;
const MINT_B = A[1] as Address;
const VAULT_A = A[2] as Address;
const VAULT_B = A[3] as Address;
const CONFIG = A[4] as Address;
const ORACLE = A[5] as Address;
const AUTH = A[6] as Address;
const EXTRA_1 = A[7] as Address;
const EXTRA_2 = A[8] as Address;

describe("little-endian byte codecs", () => {
  it("round-trips u8, u16, u32, i32, u64, i64, u128 and addresses", () => {
    const buf = new Uint8Array(80);
    buf[0] = 251;
    putU16(buf, 1, 65_500);
    buf.set(writeU32Le(0xdead_beef), 3);
    putI32(buf, 7, -123_456);
    putU64(buf, 11, U64_MAX - 7n);
    putI64(buf, 19, -987_654_321_000n);
    putU128(buf, 27, U128_MAX - 42n);
    putAddr(buf, 43, MINT_A);

    expect(readU8(buf, 0)).toBe(251);
    expect(readU16Le(buf, 1)).toBe(65_500);
    expect(readU32Le(buf, 3)).toBe(0xdead_beef);
    expect(readI32Le(buf, 7)).toBe(-123_456);
    expect(readU64Le(buf, 11)).toBe(U64_MAX - 7n);
    expect(readI64Le(buf, 19)).toBe(-987_654_321_000n);
    expect(readU128Le(buf, 27)).toBe(U128_MAX - 42n);
    expect(readAddress(buf, 43)).toBe(MINT_A);
  });

  it("fails closed on out-of-bounds reads and throws on out-of-range writes", () => {
    const tiny = new Uint8Array(3);
    expect(readU8(tiny, -1)).toBeNull();
    expect(readU8(tiny, 3)).toBeNull();
    expect(readU16Le(tiny, 2)).toBeNull();
    expect(readU32Le(tiny, 0)).toBeNull();
    expect(readU64Le(tiny, 0)).toBeNull();
    expect(readU128Le(tiny, 0)).toBeNull();
    expect(readAddress(tiny, 0)).toBeNull();
    expect(() => writeU32Le(-1)).toThrow(RangeError);
    expect(() => writeU64Le(-1n)).toThrow(RangeError);
    expect(() => writeU64Le(U64_MAX + 1n)).toThrow(RangeError);
    expect(() => writeU128Le(U128_MAX + 1n)).toThrow(RangeError);
  });
});

describe("on-chain pool-state decoders", () => {
  it("decodes Raydium CPMM and rejects bad discriminator, size, or duplicate mints", () => {
    const buf = new Uint8Array(RAYDIUM_CPMM_POOL_SIZE);
    buf.set([247, 237, 227, 245, 215, 195, 222, 70], 0);
    putAddr(buf, 8, CONFIG);
    putAddr(buf, 72, VAULT_A);
    putAddr(buf, 104, VAULT_B);
    putAddr(buf, 168, MINT_A);
    putAddr(buf, 200, MINT_B);
    putAddr(buf, 232, TOKEN_PROGRAM);
    putAddr(buf, 264, TOKEN_2022_PROGRAM);
    putAddr(buf, 296, ORACLE);
    buf[329] = 1 << 2;
    putU64(buf, 341, 11n);
    putU64(buf, 373, 1_700_000_000n);

    const decoded = decodeRaydiumCpmmPool(buf);
    expect(decoded?.swapsDisabled).toBe(true);
    expect(decoded?.protocolFees0).toBe(11n);
    expect(decoded?.token1Program).toBe(TOKEN_2022_PROGRAM);

    expect(decodeRaydiumCpmmPool(buf.subarray(0, 636))).toBeNull();
    const badDisc = buf.slice();
    badDisc[0] = 0;
    expect(decodeRaydiumCpmmPool(badDisc)).toBeNull();
    const sameMint = buf.slice();
    putAddr(sameMint, 200, MINT_A);
    expect(decodeRaydiumCpmmPool(sameMint)).toBeNull();
  });

  it("decodes Raydium AMM v4 and rejects uninitialized or zero-denominator pools", () => {
    const buf = new Uint8Array(RAYDIUM_AMM_V4_POOL_SIZE);
    putU64(buf, 0, 6n);
    putU64(buf, 8, 254n);
    putU64(buf, 176, 25n);
    putU64(buf, 184, 10_000n);
    putAddr(buf, 336, VAULT_A);
    putAddr(buf, 368, VAULT_B);
    putAddr(buf, 400, MINT_A);
    putAddr(buf, 432, MINT_B);

    const decoded = decodeRaydiumAmmV4Pool(buf);
    expect(decoded?.status).toBe(6n);
    expect(decoded?.swapFeeNumerator).toBe(25n);

    const uninit = buf.slice();
    putU64(uninit, 0, 0n);
    expect(decodeRaydiumAmmV4Pool(uninit)).toBeNull();
    const zeroDen = buf.slice();
    putU64(zeroDen, 184, 0n);
    expect(decodeRaydiumAmmV4Pool(zeroDen)).toBeNull();
  });

  it("decodes Orca Whirlpool and rejects out-of-range sqrtPriceX64", () => {
    const buf = new Uint8Array(WHIRLPOOL_ACCOUNT_SIZE);
    buf.set([63, 149, 209, 12, 225, 128, 99, 9], 0);
    putAddr(buf, 8, CONFIG);
    putU16(buf, 41, 64);
    putU16(buf, 45, 3000);
    putU128(buf, 49, 1_000_000_000_000n);
    putU128(buf, 65, 1n << 64n);
    putI32(buf, 81, -420);
    putAddr(buf, 101, MINT_A);
    putAddr(buf, 133, VAULT_A);
    putAddr(buf, 181, MINT_B);
    putAddr(buf, 213, VAULT_B);

    const decoded = decodeWhirlpoolPool(buf);
    expect(decoded?.tickSpacing).toBe(64);
    expect(decoded?.tickCurrentIndex).toBe(-420);
    expect(decoded?.sqrtPriceX64).toBe(1n << 64n);

    const zeroPrice = buf.slice();
    putU128(zeroPrice, 65, 0n);
    expect(decodeWhirlpoolPool(zeroPrice)).toBeNull();
  });

  it("decodes Meteora DLMM, Saber, Manifest, and LaunchLab headers with fail-closed checks", () => {
    const dlmm = new Uint8Array(DLMM_PAIR_SIZE);
    dlmm.set([33, 11, 49, 98, 181, 101, 177, 13], 0);
    putU16(dlmm, 8, 2500);
    putI32(dlmm, 76, -12);
    putU16(dlmm, 80, 10);
    dlmm[82] = 0;
    putAddr(dlmm, 88, MINT_A);
    putAddr(dlmm, 120, MINT_B);
    putAddr(dlmm, 152, VAULT_A);
    putAddr(dlmm, 184, VAULT_B);
    putAddr(dlmm, 552, ORACLE);
    expect(decodeDlmmPairHeader(dlmm)?.activeId).toBe(-12);
    const badBinStep = dlmm.slice();
    putU16(badBinStep, 80, 0);
    expect(decodeDlmmPairHeader(badBinStep)).toBeNull();

    const saber = new Uint8Array(SABER_POOL_SIZE);
    saber[0] = 1;
    saber[1] = 1;
    saber[2] = 255;
    putU64(saber, 3, 100n);
    putU64(saber, 11, 200n);
    putAddr(saber, 107, VAULT_A);
    putAddr(saber, 139, VAULT_B);
    putAddr(saber, 203, MINT_A);
    putAddr(saber, 235, MINT_B);
    putAddr(saber, 267, EXTRA_1);
    putAddr(saber, 299, EXTRA_2);
    putU64(saber, 363, 4n);
    putU64(saber, 371, 10_000n);
    expect(decodeSaberPool(saber)?.isPaused).toBe(true);
    const badFlag = saber.slice();
    badFlag[1] = 2;
    expect(decodeSaberPool(badFlag)).toBeNull();

    const manifest = new Uint8Array(MANIFEST_HEADER_SIZE + 80);
    putU64(manifest, 0, MANIFEST_MARKET_DISCRIMINANT);
    manifest[9] = 9;
    manifest[10] = 6;
    putAddr(manifest, 16, MINT_A);
    putAddr(manifest, 48, MINT_B);
    putAddr(manifest, 80, VAULT_A);
    putAddr(manifest, 112, VAULT_B);
    putU64(manifest, 184, 5_000_000n);
    expect(decodeManifestHeader(manifest)?.quoteVolume).toBe(5_000_000n);
    expect(decodeManifestHeader(new Uint8Array(MANIFEST_HEADER_SIZE))).toBeNull();

    const launch = new Uint8Array(LAUNCHLAB_POOL_SIZE);
    launch.set([247, 237, 227, 245, 215, 195, 222, 70], 0);
    launch[17] = 0;
    launch[18] = 6;
    launch[19] = 9;
    putU64(launch, 37, 1_000_000n);
    putU64(launch, 45, 30_000_000_000n);
    putAddr(launch, 109, CONFIG);
    putAddr(launch, 141, AUTH);
    putAddr(launch, 173, MINT_A);
    putAddr(launch, 205, MINT_B);
    putAddr(launch, 237, VAULT_A);
    putAddr(launch, 269, VAULT_B);
    putAddr(launch, 301, EXTRA_1);
    expect(decodeLaunchLabPool(launch)?.virtualQuote).toBe(30_000_000_000n);
    expect(decodeLaunchLabPool(launch.subarray(0, 100))).toBeNull();
  });
});
