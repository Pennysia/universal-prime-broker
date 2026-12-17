/**
 * GMTrade (GMX-Solana, `gmsol_store` program `Gmso1uvJ…`) pure Anchor instruction encoders.
 *
 * Verified live against Solana mainnet and `gmsol-labs/gmx-solana` (`idls/gmsol_store.json`,
 * `crates/sdk/src/{pda,builders/order/create,builders/user}.rs`) on 2026-12-16:
 * - Zero standing token approvals (Rule 8); exact bigint math (Rule 7).
 */
import type { Address } from "@solana/kit";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "../constants";
import { deriveAta } from "../tx/ata";
import { createAtaIdempotent, u64le } from "../tx/builders";
import type { Ix } from "../types";
import {
  deriveGmtradeEventAuthority,
  deriveGmtradeMarketAddress,
  deriveGmtradeOrderAddress,
  deriveGmtradePositionAddress,
  deriveGmtradeUserAddress,
  GMSOL_DEFAULT_STORE,
  GMSOL_STORE_PROGRAM_ID,
  type GMTRADE_ORDER_KIND_LIMIT_DECREASE,
  GMTRADE_ORDER_KIND_LIMIT_INCREASE,
  type GMTRADE_ORDER_KIND_MARKET_DECREASE,
  GMTRADE_ORDER_KIND_MARKET_INCREASE,
  type GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE,
  type GmtradeMarketMeta,
} from "./gmtrade-state";

// Exact Anchor 8-byte discriminators from `gmsol-labs/gmx-solana/crates/programs/idls/gmsol_store.json`
const DISC_PREPARE_USER = new Uint8Array([190, 173, 143, 193, 139, 80, 231, 133]);
const DISC_PREPARE_POSITION = new Uint8Array([178, 215, 55, 90, 137, 15, 108, 15]);
const DISC_CREATE_ORDER_V2 = new Uint8Array([200, 157, 3, 182, 3, 164, 162, 240]);

export type GmtradeOrderKind =
  | typeof GMTRADE_ORDER_KIND_MARKET_INCREASE
  | typeof GMTRADE_ORDER_KIND_MARKET_DECREASE
  | typeof GMTRADE_ORDER_KIND_LIMIT_INCREASE
  | typeof GMTRADE_ORDER_KIND_LIMIT_DECREASE
  | typeof GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE;

export interface GmtradeOrderParams {
  readonly kind: GmtradeOrderKind;
  readonly decreaseSwapType: number | null;
  readonly executionLamports: bigint;
  readonly initialCollateralDeltaAmount: bigint;
  readonly sizeDeltaValueE20: bigint;
  readonly isLong: boolean;
  readonly isCollateralLong: boolean;
  readonly minOutput: bigint | null;
  readonly triggerPrice?: bigint | null;
  readonly acceptablePrice: bigint | null;
  readonly shouldUnwrapNativeToken: boolean;
}

function u128le(value: bigint): Uint8Array {
  if (value < 0n) throw new RangeError("u128 must be non-negative");
  const out = new Uint8Array(16);
  const view = new DataView(out.buffer);
  view.setBigUint64(0, value & 0xffff_ffff_ffff_ffffn, true);
  view.setBigUint64(8, (value >> 64n) & 0xffff_ffff_ffff_ffffn, true);
  return out;
}

function concatBytes(parts: readonly (Uint8Array | readonly number[])[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Encodes `CreateOrderParams` matching `gmsol_store` Borsh layout. */
export function encodeGmtradeOrderParams(p: GmtradeOrderParams): Uint8Array {
  return concatBytes([
    new Uint8Array([p.kind]),
    p.decreaseSwapType === null ? new Uint8Array([0]) : new Uint8Array([1, p.decreaseSwapType]),
    u64le(p.executionLamports),
    new Uint8Array([0]), // swap_path_length = 0
    u64le(p.initialCollateralDeltaAmount),
    u128le(p.sizeDeltaValueE20),
    new Uint8Array([p.isLong ? 1 : 0]),
    new Uint8Array([p.isCollateralLong ? 1 : 0]),
    p.minOutput === null
      ? new Uint8Array([0])
      : concatBytes([new Uint8Array([1]), u128le(p.minOutput)]),
    p.triggerPrice === undefined || p.triggerPrice === null
      ? new Uint8Array([0])
      : concatBytes([new Uint8Array([1]), u128le(p.triggerPrice)]),
    p.acceptablePrice === null
      ? new Uint8Array([0])
      : concatBytes([new Uint8Array([1]), u128le(p.acceptablePrice)]),
    new Uint8Array([p.shouldUnwrapNativeToken ? 1 : 0]),
    new Uint8Array([0]), // valid_from_ts = None
  ]);
}

export async function gmtradePrepareUserIx(
  owner: Address,
  store: Address = GMSOL_DEFAULT_STORE,
): Promise<Ix> {
  const user = await deriveGmtradeUserAddress(owner, store);
  return {
    programAddress: GMSOL_STORE_PROGRAM_ID,
    accounts: [
      { address: owner, role: "ws" },
      { address: store, role: "r" },
      { address: user, role: "w" },
      { address: SYSTEM_PROGRAM, role: "r" },
    ],
    data: DISC_PREPARE_USER,
  };
}

export async function gmtradePreparePositionIx(params: {
  readonly owner: Address;
  readonly market: Address;
  readonly position: Address;
  readonly orderParams: GmtradeOrderParams;
  readonly store?: Address;
}): Promise<Ix> {
  const store = params.store ?? GMSOL_DEFAULT_STORE;
  return {
    programAddress: GMSOL_STORE_PROGRAM_ID,
    accounts: [
      { address: params.owner, role: "ws" },
      { address: store, role: "r" },
      { address: params.market, role: "r" },
      { address: params.position, role: "w" },
      { address: SYSTEM_PROGRAM, role: "r" },
    ],
    data: concatBytes([DISC_PREPARE_POSITION, encodeGmtradeOrderParams(params.orderParams)]),
  };
}

/**
 * Builds the atomic instruction group for a GMTrade market increase or decrease order:
 * optional `prepare_user`, idempotent order escrow ATAs, optional `prepare_position`,
 * and `create_order_v2` (25 accounts matching Anchor IDL).
 */
export async function buildGmtradeMarketOrderIxs(params: {
  readonly owner: Address;
  readonly marketMeta: GmtradeMarketMeta;
  readonly collateralMint: Address;
  readonly nonce32: Uint8Array;
  readonly orderParams: GmtradeOrderParams;
  readonly needsPrepareUser: boolean;
  readonly needsPreparePosition: boolean;
}): Promise<readonly Ix[]> {
  const { owner, marketMeta, collateralMint, nonce32, orderParams } = params;
  const store = marketMeta.store;
  const isIncrease =
    orderParams.kind === GMTRADE_ORDER_KIND_MARKET_INCREASE ||
    orderParams.kind === GMTRADE_ORDER_KIND_LIMIT_INCREASE;
  const [market, user, position, order, eventAuthority] = await Promise.all([
    deriveGmtradeMarketAddress(marketMeta.marketTokenMint, store),
    deriveGmtradeUserAddress(owner, store),
    deriveGmtradePositionAddress(
      owner,
      marketMeta.marketTokenMint,
      collateralMint,
      orderParams.isLong,
      store,
    ),
    deriveGmtradeOrderAddress(owner, nonce32, store),
    deriveGmtradeEventAuthority(),
  ]);

  const ixs: Ix[] = [];
  if (params.needsPrepareUser) ixs.push(await gmtradePrepareUserIx(owner, store));

  const seenAtas = new Set<string>();
  const ensureEscrowAta = async (mint: Address): Promise<Address> => {
    const ata = await deriveAta(order, mint, TOKEN_PROGRAM);
    if (!seenAtas.has(ata)) {
      seenAtas.add(ata);
      ixs.push(
        createAtaIdempotent({ payer: owner, ata, owner: order, mint, tokenProgram: TOKEN_PROGRAM }),
      );
    }
    return ata;
  };

  const payToken = isIncrease ? collateralMint : null;
  const receiveToken = isIncrease ? null : collateralMint;
  const payTokenEscrow = payToken !== null ? await ensureEscrowAta(payToken) : null;
  const receiveTokenEscrow = receiveToken !== null ? await ensureEscrowAta(receiveToken) : null;
  const longTokenEscrow = await ensureEscrowAta(marketMeta.longTokenMint);
  const shortTokenEscrow = await ensureEscrowAta(marketMeta.shortTokenMint);
  const payTokenSource = payToken !== null ? await deriveAta(owner, payToken, TOKEN_PROGRAM) : null;

  if (!isIncrease) {
    const ownerReceiveAta = await deriveAta(owner, collateralMint, TOKEN_PROGRAM);
    ixs.push(
      createAtaIdempotent({
        payer: owner,
        ata: ownerReceiveAta,
        owner,
        mint: collateralMint,
        tokenProgram: TOKEN_PROGRAM,
      }),
    );
  }

  if (params.needsPreparePosition) {
    ixs.push(await gmtradePreparePositionIx({ owner, market, position, orderParams, store }));
  }

  const none = { address: GMSOL_STORE_PROGRAM_ID, role: "r" as const };
  ixs.push({
    programAddress: GMSOL_STORE_PROGRAM_ID,
    accounts: [
      { address: owner, role: "ws" },
      { address: owner, role: "r" },
      { address: store, role: "r" },
      { address: market, role: "w" },
      { address: user, role: "w" },
      { address: order, role: "w" },
      { address: position, role: "w" },
      payToken !== null ? { address: payToken, role: "r" } : none,
      { address: receiveToken ?? collateralMint, role: "r" },
      { address: marketMeta.longTokenMint, role: "r" },
      { address: marketMeta.shortTokenMint, role: "r" },
      payTokenEscrow !== null ? { address: payTokenEscrow, role: "w" } : none,
      receiveTokenEscrow !== null ? { address: receiveTokenEscrow, role: "w" } : none,
      { address: longTokenEscrow, role: "w" },
      { address: shortTokenEscrow, role: "w" },
      payTokenSource !== null ? { address: payTokenSource, role: "w" } : none,
      { address: SYSTEM_PROGRAM, role: "r" },
      { address: TOKEN_PROGRAM, role: "r" },
      { address: ATA_PROGRAM, role: "r" },
      none,
      none,
      none,
      none,
      { address: eventAuthority, role: "r" },
      { address: GMSOL_STORE_PROGRAM_ID, role: "r" },
    ],
    data: concatBytes([
      DISC_CREATE_ORDER_V2,
      nonce32,
      encodeGmtradeOrderParams(orderParams),
      new Uint8Array([0]),
    ]),
  });
  return ixs;
}
