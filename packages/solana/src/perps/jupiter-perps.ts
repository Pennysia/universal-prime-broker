/**
 * Jupiter Perps (JLP pool, program PERPHjGB…) pure instruction encoders, PDA derivations,
 * and keeper request-close outcome classifier. The wallet signs market requests alone with
 * direct SPL transfer to the request's own token account (zero standing approvals).
 */
import { createHash } from "node:crypto";
import { type Address, address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "../constants";
import { deriveAta } from "../tx/ata";
import { u64le } from "../tx/builders";
import type { Ix } from "../types";

export const JUPITER_PERPS_PROGRAM_ID = address("PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu");
export const JUPITER_PERPS_POOL = address("5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq");
export const JUPITER_USDC_MINT = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const JUPITER_USDC_CUSTODY = address("G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa");

export type JupiterPerpsSide = "long" | "short";
export type JupiterPerpsSymbol = "SOL" | "ETH" | "BTC";

export interface JupiterPerpsMarketMeta {
  readonly symbol: JupiterPerpsSymbol;
  readonly custody: Address;
  readonly mint: Address;
  readonly decimals: number;
  readonly agOracle: Address;
}

export const JUPITER_PERPS_MARKETS: readonly JupiterPerpsMarketMeta[] = [
  {
    symbol: "SOL",
    custody: address("7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz"),
    mint: address("So11111111111111111111111111111111111111112"),
    decimals: 9,
    agOracle: address("FYq2BWQ1V5P1WFBqr3qB2Kb5yHVvSv7upzKodgQE5zXh"),
  },
  {
    symbol: "ETH",
    custody: address("AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn"),
    mint: address("7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs"),
    decimals: 8,
    agOracle: address("AFZnHPzy4mvVCffrVwhewHbFc93uTHvDSFrVH7GtfXF1"),
  },
  {
    symbol: "BTC",
    custody: address("5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm"),
    mint: address("3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh"),
    decimals: 8,
    agOracle: address("hUqAT1KQ7eW1i6Csp9CXYtpPfSAvi835V7wKi5fRfmC"),
  },
];

const addrEnc = getAddressEncoder();
const textEnc = new TextEncoder();

function anchorDisc(name: string): Uint8Array {
  return Uint8Array.from(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));
}

function bytesHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export const INCREASE_MARKET_REQUEST_DISC = anchorDisc("create_increase_position_market_request");
export const DECREASE_MARKET_REQUEST_DISC = anchorDisc("create_decrease_position_market_request");

const FILL_DISCS = new Set(
  [
    "increase_position4",
    "increase_position_pre_swap",
    "increase_position_with_internal_swap",
    "decrease_position4",
    "decrease_position_with_internal_swap",
    "decrease_position_with_tpsl",
    "decrease_position_with_tpsl_and_internal_swap",
  ].map((n) => bytesHex(anchorDisc(n))),
);

const CLOSE_REQUEST_DISCS = new Set(
  ["close_position_request2", "close_position_request3"].map((n) => bytesHex(anchorDisc(n))),
);

/** Classifies a closed PositionRequest transaction: filled by keeper, rejected/refunded, or null. */
export function requestCloseOutcome(
  instructionDatas: readonly Uint8Array[],
): "filled" | "rejected" | null {
  const tags = instructionDatas.map((d) => bytesHex(d.subarray(0, 8)));
  if (tags.some((t) => FILL_DISCS.has(t))) return "filled";
  if (tags.some((t) => CLOSE_REQUEST_DISCS.has(t))) return "rejected";
  return null;
}

export function jupiterPerpsMarket(symbol: string): JupiterPerpsMarketMeta | null {
  const clean = symbol.trim().toUpperCase();
  return JUPITER_PERPS_MARKETS.find((m) => m.symbol === clean) ?? null;
}

export function collateralCustodyOf(
  market: JupiterPerpsMarketMeta,
  side: JupiterPerpsSide,
): Address {
  return side === "long" ? market.custody : JUPITER_USDC_CUSTODY;
}

export async function deriveJupiterPerpetuals(): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: JUPITER_PERPS_PROGRAM_ID,
    seeds: [textEnc.encode("perpetuals")],
  });
  return pda;
}

export async function deriveJupiterEventAuthority(): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: JUPITER_PERPS_PROGRAM_ID,
    seeds: [textEnc.encode("__event_authority")],
  });
  return pda;
}

/** Position PDA: ["position", owner, pool, custody, collateralCustody, [1 long | 2 short]]. */
export async function deriveJupiterPosition(
  owner: Address,
  market: JupiterPerpsMarketMeta,
  side: JupiterPerpsSide,
): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: JUPITER_PERPS_PROGRAM_ID,
    seeds: [
      textEnc.encode("position"),
      addrEnc.encode(owner),
      addrEnc.encode(JUPITER_PERPS_POOL),
      addrEnc.encode(market.custody),
      addrEnc.encode(collateralCustodyOf(market, side)),
      Uint8Array.of(side === "long" ? 1 : 2),
    ],
  });
  return pda;
}

/** PositionRequest PDA: ["position_request", position, counter (u64 LE), [1 inc | 2 dec]]. */
export async function deriveJupiterPositionRequest(
  position: Address,
  counter: bigint,
  change: "increase" | "decrease",
): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: JUPITER_PERPS_PROGRAM_ID,
    seeds: [
      textEnc.encode("position_request"),
      addrEnc.encode(position),
      Uint8Array.from(u64le(counter)),
      Uint8Array.of(change === "increase" ? 1 : 2),
    ],
  });
  return pda;
}

function optU64(value: bigint | null): number[] {
  return value === null ? [0] : [1, ...u64le(value)];
}

async function buildRequestAccounts(params: {
  owner: Address;
  position: Address;
  request: Address;
  market: JupiterPerpsMarketMeta;
  side: JupiterPerpsSide;
  positionWritable: boolean;
}) {
  const [ownerAta, requestAta, perpetuals, eventAuthority] = await Promise.all([
    deriveAta(params.owner, JUPITER_USDC_MINT, TOKEN_PROGRAM),
    deriveAta(params.request, JUPITER_USDC_MINT, TOKEN_PROGRAM),
    deriveJupiterPerpetuals(),
    deriveJupiterEventAuthority(),
  ]);
  return [
    { address: params.owner, role: "ws" as const },
    { address: ownerAta, role: "w" as const },
    { address: perpetuals, role: "r" as const },
    { address: JUPITER_PERPS_POOL, role: "r" as const },
    { address: params.position, role: params.positionWritable ? ("w" as const) : ("r" as const) },
    { address: params.request, role: "w" as const },
    { address: requestAta, role: "w" as const },
    { address: params.market.custody, role: "r" as const },
    { address: collateralCustodyOf(params.market, params.side), role: "r" as const },
    { address: JUPITER_USDC_MINT, role: "r" as const },
    { address: JUPITER_PERPS_PROGRAM_ID, role: "r" as const }, // referral: none
    { address: TOKEN_PROGRAM, role: "r" as const },
    { address: ATA_PROGRAM, role: "r" as const },
    { address: SYSTEM_PROGRAM, role: "r" as const },
    { address: eventAuthority, role: "r" as const },
    { address: JUPITER_PERPS_PROGRAM_ID, role: "r" as const },
  ];
}

export interface JupiterIncreaseInput {
  readonly owner: Address;
  readonly market: JupiterPerpsMarketMeta;
  readonly side: JupiterPerpsSide;
  readonly sizeUsdDelta: bigint;
  readonly collateralTokenDelta: bigint;
  readonly priceSlippage: bigint;
  readonly jupiterMinimumOut: bigint | null;
  readonly counter: bigint;
}

export async function createIncreasePositionMarketRequestIx(
  input: JupiterIncreaseInput,
): Promise<{ ix: Ix; position: Address; request: Address }> {
  if (input.sizeUsdDelta <= 0n || input.collateralTokenDelta <= 0n || input.priceSlippage <= 0n) {
    throw new RangeError("jupiter increase request amounts must be positive");
  }
  const position = await deriveJupiterPosition(input.owner, input.market, input.side);
  const request = await deriveJupiterPositionRequest(position, input.counter, "increase");
  const accounts = await buildRequestAccounts({
    owner: input.owner,
    position,
    request,
    market: input.market,
    side: input.side,
    positionWritable: true,
  });
  const data = Uint8Array.from([
    ...INCREASE_MARKET_REQUEST_DISC,
    ...u64le(input.sizeUsdDelta),
    ...u64le(input.collateralTokenDelta),
    input.side === "long" ? 1 : 2,
    ...u64le(input.priceSlippage),
    ...optU64(input.jupiterMinimumOut),
    ...u64le(input.counter),
  ]);
  return { ix: { programAddress: JUPITER_PERPS_PROGRAM_ID, accounts, data }, position, request };
}

export interface JupiterDecreaseInput {
  readonly owner: Address;
  readonly market: JupiterPerpsMarketMeta;
  readonly side: JupiterPerpsSide;
  readonly priceSlippage: bigint;
  readonly jupiterMinimumOut?: bigint | null;
  readonly counter: bigint;
  readonly entirePosition?: boolean;
  readonly sizeUsdDelta?: bigint;
  readonly collateralUsdDelta?: bigint;
}

export async function createDecreasePositionMarketRequestIx(
  input: JupiterDecreaseInput,
): Promise<{ ix: Ix; position: Address; request: Address }> {
  if (input.priceSlippage <= 0n) throw new RangeError("jupiter priceSlippage must be positive");
  const entire = input.entirePosition ?? true;
  const position = await deriveJupiterPosition(input.owner, input.market, input.side);
  const request = await deriveJupiterPositionRequest(position, input.counter, "decrease");
  const accounts = await buildRequestAccounts({
    owner: input.owner,
    position,
    request,
    market: input.market,
    side: input.side,
    positionWritable: false,
  });
  const data = Uint8Array.from([
    ...DECREASE_MARKET_REQUEST_DISC,
    ...u64le(entire ? 0n : (input.collateralUsdDelta ?? 0n)),
    ...u64le(entire ? 0n : (input.sizeUsdDelta ?? 0n)),
    ...u64le(input.priceSlippage),
    ...optU64(input.jupiterMinimumOut ?? null),
    1,
    entire ? 1 : 0, // entirePosition: Some(bool)
    ...u64le(input.counter),
  ]);
  return { ix: { programAddress: JUPITER_PERPS_PROGRAM_ID, accounts, data }, position, request };
}
