/**
 * Phoenix Perps & Ember USDC wrapper pure PDA derivations and instruction encoders:
 * - Phoenix Trader PDA (`EtrnLzgb…`), global vault PDA, Ember vault PDA (`EMBERpYN…`)
 * - Ember `deposit` (USDC -> PhUSD) and `withdraw` (PhUSD -> USDC, Borsh `Option<u64>`)
 * - Phoenix `deposit_funds` and `withdraw_funds` cross-margin collateral instructions
 */
import { createHash } from "node:crypto";
import { type Address, address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { TOKEN_PROGRAM } from "../constants";
import { deriveAta } from "../tx/ata";
import { u64le } from "../tx/builders";
import type { Ix } from "../types";

export const PHOENIX_PERPS_PROGRAM_ID = address("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
export const EMBER_PROGRAM_ID = address("EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy");
export const EMBER_STATE = address("6ur7v6AXNpnHeEb6xuk7PyezvZ1i5GrgYyWZkNCpzbRz");
export const PHOENIX_LOG_AUTHORITY = address("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS");
export const PHOENIX_GLOBAL_CONFIG = address("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ");
export const PHOENIX_USD_MINT = address("PhUsd11YkbjSaWjFncfAAmatntsjx3MgDR9B6g1ks3A");
export const PHOENIX_USDC_MINT = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

const addrEnc = getAddressEncoder();
const textEnc = new TextEncoder();

export interface PhoenixExchangeKeys {
  readonly globalTraderIndex: readonly Address[];
  readonly activeTraderBuffer: readonly Address[];
  readonly perpAssetMap: Address;
  readonly withdrawQueue: Address;
}

export function phoenixDiscriminator(
  name: string,
  kind: "global" | "account" = "global",
): Uint8Array {
  return Uint8Array.from(createHash("sha256").update(`${kind}:${name}`).digest().subarray(0, 8));
}

/** Trader PDA: ["trader", authority, [pdaIndex], [subaccountIndex]] under Phoenix Perps. */
export async function derivePhoenixTrader(
  authority: Address,
  subaccount = 0,
  pdaIndex = 0,
): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: PHOENIX_PERPS_PROGRAM_ID,
    seeds: [
      textEnc.encode("trader"),
      addrEnc.encode(authority),
      Uint8Array.of(pdaIndex),
      Uint8Array.of(subaccount),
    ],
  });
  return pda;
}

/** Phoenix global vault PDA: ["vault", PhUSD mint] under Phoenix Perps. */
export async function derivePhoenixGlobalVault(): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: PHOENIX_PERPS_PROGRAM_ID,
    seeds: [textEnc.encode("vault"), addrEnc.encode(PHOENIX_USD_MINT)],
  });
  return pda;
}

/** Ember vault PDA: [Phoenix program id, "vault"] under Ember. */
export async function deriveEmberVault(): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: EMBER_PROGRAM_ID,
    seeds: [addrEnc.encode(PHOENIX_PERPS_PROGRAM_ID), textEnc.encode("vault")],
  });
  return pda;
}

async function emberAccounts(owner: Address) {
  const [usdcAta, phUsdAta, vault] = await Promise.all([
    deriveAta(owner, PHOENIX_USDC_MINT, TOKEN_PROGRAM),
    deriveAta(owner, PHOENIX_USD_MINT, TOKEN_PROGRAM),
    deriveEmberVault(),
  ]);
  return [
    { address: owner, role: "rs" as const },
    { address: EMBER_STATE, role: "r" as const },
    { address: PHOENIX_USDC_MINT, role: "r" as const },
    { address: PHOENIX_USD_MINT, role: "w" as const },
    { address: usdcAta, role: "w" as const },
    { address: phUsdAta, role: "w" as const },
    { address: vault, role: "w" as const },
    { address: TOKEN_PROGRAM, role: "r" as const },
  ];
}

/** Ember `deposit(amount)`: wraps wallet USDC 1:1 into PhUSD with zero token approvals. */
export async function emberDepositIx(owner: Address, amountRaw: bigint): Promise<Ix> {
  if (amountRaw <= 0n) throw new RangeError("ember deposit amount must be positive");
  const accounts = await emberAccounts(owner);
  const data = Uint8Array.from([...phoenixDiscriminator("deposit"), ...u64le(amountRaw)]);
  return { programAddress: EMBER_PROGRAM_ID, accounts, data };
}

/**
 * Ember `withdraw(Some(amount))`: unwraps PhUSD 1:1 into USDC.
 * Uses identical account order to `deposit` and Borsh `Option<u64>` (`[1, u64 LE]`).
 */
export async function emberWithdrawIx(owner: Address, amountRaw: bigint): Promise<Ix> {
  if (amountRaw <= 0n) throw new RangeError("ember withdraw amount must be positive");
  const accounts = await emberAccounts(owner);
  const data = Uint8Array.from([...phoenixDiscriminator("withdraw"), 1, ...u64le(amountRaw)]);
  return { programAddress: EMBER_PROGRAM_ID, accounts, data };
}

/** Phoenix `deposit_funds(amount)`: moves wallet PhUSD into cross-margin Trader subaccount 0. */
export async function phoenixDepositFundsIx(
  owner: Address,
  amountRaw: bigint,
  keys: PhoenixExchangeKeys,
): Promise<Ix> {
  if (amountRaw <= 0n) throw new RangeError("phoenix deposit amount must be positive");
  const [phUsdAta, trader, vault] = await Promise.all([
    deriveAta(owner, PHOENIX_USD_MINT, TOKEN_PROGRAM),
    derivePhoenixTrader(owner, 0, 0),
    derivePhoenixGlobalVault(),
  ]);
  const arenas = [
    ...keys.globalTraderIndex.map((a) => ({ address: a, role: "w" as const })),
    ...keys.activeTraderBuffer.map((a) => ({ address: a, role: "w" as const })),
  ];
  const data = Uint8Array.from([...phoenixDiscriminator("deposit_funds"), ...u64le(amountRaw)]);
  return {
    programAddress: PHOENIX_PERPS_PROGRAM_ID,
    accounts: [
      { address: PHOENIX_PERPS_PROGRAM_ID, role: "r" },
      { address: PHOENIX_LOG_AUTHORITY, role: "r" },
      { address: PHOENIX_GLOBAL_CONFIG, role: "w" },
      { address: owner, role: "rs" },
      { address: phUsdAta, role: "w" },
      { address: trader, role: "w" },
      { address: vault, role: "w" },
      { address: TOKEN_PROGRAM, role: "r" },
      ...arenas,
    ],
    data,
  };
}

/** Phoenix `withdraw_funds(amount)`: withdraws PhUSD from cross-margin Trader subaccount 0. */
export async function phoenixWithdrawFundsIx(
  owner: Address,
  amountRaw: bigint,
  keys: PhoenixExchangeKeys,
): Promise<Ix> {
  if (amountRaw <= 0n) throw new RangeError("phoenix withdraw amount must be positive");
  const [phUsdAta, trader, vault] = await Promise.all([
    deriveAta(owner, PHOENIX_USD_MINT, TOKEN_PROGRAM),
    derivePhoenixTrader(owner, 0, 0),
    derivePhoenixGlobalVault(),
  ]);
  const arenas = [
    ...keys.globalTraderIndex.map((a) => ({ address: a, role: "w" as const })),
    ...keys.activeTraderBuffer.map((a) => ({ address: a, role: "w" as const })),
  ];
  const data = Uint8Array.from([...phoenixDiscriminator("withdraw_funds"), ...u64le(amountRaw)]);
  return {
    programAddress: PHOENIX_PERPS_PROGRAM_ID,
    accounts: [
      { address: PHOENIX_PERPS_PROGRAM_ID, role: "r" },
      { address: PHOENIX_LOG_AUTHORITY, role: "r" },
      { address: PHOENIX_GLOBAL_CONFIG, role: "w" },
      { address: owner, role: "rs" },
      { address: trader, role: "w" },
      { address: keys.perpAssetMap, role: "w" },
      { address: vault, role: "w" },
      { address: phUsdAta, role: "w" },
      { address: TOKEN_PROGRAM, role: "r" },
      ...arenas,
      { address: keys.withdrawQueue, role: "w" },
    ],
    data,
  };
}
