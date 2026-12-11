/**
 * 1inch Fusion Solana Borsh `OrderConfig` decoder, base58 decoder, order hash, and escrow PDA
 * derivation (1inch/solana-fusion-protocol, MIT, Anchor 0.31.1; verified 2026-12-11).
 */
import { createHash } from "node:crypto";
import {
  type Address,
  address,
  getAddressEncoder,
  getBase58Encoder,
  getProgramDerivedAddress,
} from "@solana/kit";
import { MAX_IX_DATA_BYTES } from "../instruction";

/** 1inch Fusion escrow program (1inch/solana-fusion-protocol, MIT, Anchor 0.31.1). */
export const FUSION_PROGRAM: Address = address("HNarfxC3kYMMhFkxUFeYb8wHVdPzY5t9pupqW5fL2meM");

export const FUSION_LIMITS = {
  maxInstructions: 8,
  maxPoints: 16,
  maxStartDelaySec: 120,
  maxStartAgeSec: 60,
  minAuctionSec: 60,
  maxLifetimeSec: 15 * 60,
  maxCancellationPremium: 10_000n,
  maxCancellationAuctionSec: 3_600,
} as const;

const addrEncoder = getAddressEncoder();
const b58Encoder = getBase58Encoder();
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;

export function decodeBase58(text: unknown, maxBytes = MAX_IX_DATA_BYTES): Uint8Array | null {
  if (typeof text !== "string") return null;
  if (text === "") return new Uint8Array(0);
  if (text.length > maxBytes * 2 || !BASE58_RE.test(text)) return null;
  try {
    const out = new Uint8Array(b58Encoder.encode(text));
    return out.length <= maxBytes ? out : null;
  } catch {
    return null;
  }
}

export interface FusionOrder {
  id: number;
  srcAmount: bigint;
  minDstAmount: bigint;
  estimatedDstAmount: bigint;
  expirationTime: number;
  srcAssetIsNative: boolean;
  dstAssetIsNative: boolean;
  protocolFee: number;
  integratorFee: number;
  surplusPercentage: number;
  maxCancellationPremium: bigint;
  auctionStart: number;
  auctionDuration: number;
  initialRateBump: number;
  points: { rateBump: number; timeDelta: number }[];
  cancellationAuctionDuration: number;
}

const FIXED_HEAD_BYTES = 61;

export function decodeFusionOrder(bytes: Uint8Array): FusionOrder | null {
  if (bytes.length < FIXED_HEAD_BYTES + 4) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const id = view.getUint32(0, true);
  const srcAmount = view.getBigUint64(4, true);
  const minDstAmount = view.getBigUint64(12, true);
  const estimatedDstAmount = view.getBigUint64(20, true);
  const expirationTime = view.getUint32(28, true);
  const srcNative = view.getUint8(32);
  const dstNative = view.getUint8(33);
  if (srcNative > 1 || dstNative > 1) return null;
  const protocolFee = view.getUint16(34, true);
  const integratorFee = view.getUint16(36, true);
  const surplusPercentage = view.getUint8(38);
  const maxCancellationPremium = view.getBigUint64(39, true);
  const auctionStart = view.getUint32(47, true);
  const auctionDuration = view.getUint32(51, true);
  const initialRateBump = view.getUint16(55, true);
  const count = view.getUint32(57, true);
  if (count > FUSION_LIMITS.maxPoints || bytes.length !== FIXED_HEAD_BYTES + count * 4 + 4) {
    return null;
  }
  const points: { rateBump: number; timeDelta: number }[] = [];
  for (let i = 0; i < count; i++) {
    const off = FIXED_HEAD_BYTES + i * 4;
    points.push({ rateBump: view.getUint16(off, true), timeDelta: view.getUint16(off + 2, true) });
  }
  const cancellationAuctionDuration = view.getUint32(FIXED_HEAD_BYTES + count * 4, true);
  return {
    id,
    srcAmount,
    minDstAmount,
    estimatedDstAmount,
    expirationTime,
    srcAssetIsNative: srcNative === 1,
    dstAssetIsNative: dstNative === 1,
    protocolFee,
    integratorFee,
    surplusPercentage,
    maxCancellationPremium,
    auctionStart,
    auctionDuration,
    initialRateBump,
    points,
    cancellationAuctionDuration,
  };
}

export function fusionOrderHash(
  orderBytes: Uint8Array,
  protocolDst: Address | null,
  integratorDst: Address | null,
  srcMint: Address,
  dstMint: Address,
  receiver: Address,
): Uint8Array {
  const hash = createHash("sha256");
  hash.update(orderBytes);
  const addAddr = (addr: Address) => hash.update(new Uint8Array(addrEncoder.encode(addr)));
  const addOpt = (addr: Address | null) => {
    if (addr === null) hash.update(Uint8Array.of(0));
    else {
      hash.update(Uint8Array.of(1));
      addAddr(addr);
    }
  };
  addOpt(protocolDst);
  addOpt(integratorDst);
  addAddr(srcMint);
  addAddr(dstMint);
  addAddr(receiver);
  return new Uint8Array(hash.digest());
}

export async function deriveFusionEscrow(maker: Address, orderHash: Uint8Array): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: FUSION_PROGRAM,
    seeds: [new TextEncoder().encode("escrow"), addrEncoder.encode(maker), orderHash],
  });
  return pda;
}
