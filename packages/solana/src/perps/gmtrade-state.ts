/**
 * GMTrade (GMX-Solana, `gmsol_store` program `Gmso1uvJ…`) constants, PDA derivations,
 * and zero-copy account decoders for `Market` and `Position`.
 */
import {
  type Address,
  address,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
} from "@solana/kit";

export const GMSOL_STORE_PROGRAM_ID = address("Gmso1uvJnLbawvw7yezdfCDcPydwW2s2iqG3w6MDucLo");
export const GMSOL_DEFAULT_STORE = address("CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN");
export const GMTRADE_USDC_MINT = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

export const GMTRADE_MARKET_DECIMALS = 20;
export const GMTRADE_MIN_EXECUTION_LAMPORTS = 300_000n;

export const GMTRADE_ORDER_KIND_MARKET_INCREASE = 3;
export const GMTRADE_ORDER_KIND_MARKET_DECREASE = 4;
export const GMTRADE_ORDER_KIND_LIMIT_INCREASE = 6;
export const GMTRADE_ORDER_KIND_LIMIT_DECREASE = 7;
export const GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE = 8;
export const GMTRADE_SWAP_TYPE_NO_SWAP = 0;

const MARKET_META_OFFSET = 88;
const MARKET_MIN_BYTES = 88 + 5 * 32;
const POSITION_MIN_BYTES = 232;

const enc = getAddressEncoder();
const dec = getAddressDecoder();

export interface GmtradeMarketMeta {
  readonly marketTokenMint: Address;
  readonly indexTokenMint: Address;
  readonly longTokenMint: Address;
  readonly shortTokenMint: Address;
  readonly store: Address;
}

export interface GmtradePositionState {
  readonly store: Address;
  readonly owner: Address;
  readonly marketTokenMint: Address;
  readonly collateralTokenMint: Address;
  readonly side: "long" | "short";
  readonly sizeInTokens: bigint;
  readonly collateralAmount: bigint;
  readonly sizeInUsdE20: bigint;
}

function readU128le(data: Uint8Array, offset: number): bigint {
  const view = new DataView(data.buffer, data.byteOffset + offset, 16);
  const lo = view.getBigUint64(0, true);
  const hi = view.getBigUint64(8, true);
  return lo + (hi << 64n);
}

export async function deriveGmtradeMarketAddress(
  marketTokenMint: Address,
  store: Address = GMSOL_DEFAULT_STORE,
): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: GMSOL_STORE_PROGRAM_ID,
    seeds: [Buffer.from("market"), enc.encode(store), enc.encode(marketTokenMint)],
  });
  return pda;
}

export async function deriveGmtradeUserAddress(
  owner: Address,
  store: Address = GMSOL_DEFAULT_STORE,
): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: GMSOL_STORE_PROGRAM_ID,
    seeds: [Buffer.from("user"), enc.encode(store), enc.encode(owner)],
  });
  return pda;
}

export async function deriveGmtradePositionAddress(
  owner: Address,
  marketTokenMint: Address,
  collateralTokenMint: Address,
  isLong: boolean,
  store: Address = GMSOL_DEFAULT_STORE,
): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: GMSOL_STORE_PROGRAM_ID,
    seeds: [
      Buffer.from("position"),
      enc.encode(store),
      enc.encode(owner),
      enc.encode(marketTokenMint),
      enc.encode(collateralTokenMint),
      new Uint8Array([isLong ? 1 : 2]),
    ],
  });
  return pda;
}

export async function deriveGmtradeOrderAddress(
  owner: Address,
  nonce32: Uint8Array,
  store: Address = GMSOL_DEFAULT_STORE,
): Promise<Address> {
  if (nonce32.length !== 32) throw new RangeError("GMTrade order nonce must be 32 bytes");
  const [pda] = await getProgramDerivedAddress({
    programAddress: GMSOL_STORE_PROGRAM_ID,
    seeds: [Buffer.from("order"), enc.encode(store), enc.encode(owner), nonce32],
  });
  return pda;
}

export async function deriveGmtradeEventAuthority(): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: GMSOL_STORE_PROGRAM_ID,
    seeds: [Buffer.from("__event_authority")],
  });
  return pda;
}

/** Decodes `MarketMeta` + `store` from a live `gmsol_store::Market` account buffer. */
export function decodeGmtradeMarketMeta(data: Uint8Array): GmtradeMarketMeta | null {
  if (data.length < MARKET_MIN_BYTES) return null;
  const o = MARKET_META_OFFSET;
  return {
    marketTokenMint: dec.decode(data.subarray(o, o + 32)),
    indexTokenMint: dec.decode(data.subarray(o + 32, o + 64)),
    longTokenMint: dec.decode(data.subarray(o + 64, o + 96)),
    shortTokenMint: dec.decode(data.subarray(o + 96, o + 128)),
    store: dec.decode(data.subarray(o + 128, o + 160)),
  };
}

/** Decodes a live `gmsol_store::Position` account buffer; returns `null` if uninitialized or empty. */
export function decodeGmtradePosition(data: Uint8Array): GmtradePositionState | null {
  if (data.length < POSITION_MIN_BYTES) return null;
  const kind = data[42];
  if (kind !== 1 && kind !== 2) return null;
  const sizeInUsdE20 = readU128le(data, 216);
  if (sizeInUsdE20 === 0n) return null;
  return {
    store: dec.decode(data.subarray(10, 42)),
    owner: dec.decode(data.subarray(56, 88)),
    marketTokenMint: dec.decode(data.subarray(88, 120)),
    collateralTokenMint: dec.decode(data.subarray(120, 152)),
    side: kind === 1 ? "long" : "short",
    sizeInTokens: readU128le(data, 184),
    collateralAmount: readU128le(data, 200),
    sizeInUsdE20,
  };
}
