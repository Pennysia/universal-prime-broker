/**
 * On-chain reader and binary decoder for Jupiter Perps (JLP pool, program PERPHjGB…).
 * Reads the 4 Custody accounts (SOL, ETH, BTC, USDC) and 3 Doves AG oracle accounts in ONE
 * `getMultipleAccounts` RPC batch call, computing exact prices, open interest, fees, and
 * jump-rate hourly borrow bps directly from mainnet state.
 */
import { toDecimalString } from "@upb/core/decimal";
import { lamports as toLamports, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import type { AccountInfo, Address, Rpc } from "@upb/solana/types";
import type { PerpsMarket } from "./types";

const DOVES_DISC_HEX = "70f98bd9d7d0f936";
const MAX_ORACLE_AGE_MS = 5 * 60_000;
const MAX_ORACLE_FUTURE_MS = 60_000;
const JUP_TRADING_MAX_LEVERAGE = 250;
const JUP_MAINT_MARGIN_BPS = 20; // 500x protocol liquidation limit => 0.2%
const HOURS_PER_YEAR = 8_760;
const ONE_E9 = 1_000_000_000n;

/** Mainnet Jupiter Perps Custody and Doves AG price feed accounts. */
export const JUPITER_ONCHAIN_ACCOUNTS: readonly Address[] = [
  "7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz" as Address, // 0: SOL custody
  "AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn" as Address, // 1: ETH custody
  "5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm" as Address, // 2: BTC custody
  "G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa" as Address, // 3: USDC custody
  "FYq2BWQ1V5P1WFBqr3qB2Kb5yHVvSv7upzKodgQE5zXh" as Address, // 4: SOL Doves AG
  "AFZnHPzy4mvVCffrVwhewHbFc93uTHvDSFrVH7GtfXF1" as Address, // 5: ETH Doves AG
  "hUqAT1KQ7eW1i6Csp9CXYtpPfSAvi835V7wKi5fRfmC" as Address, // 6: BTC Doves AG
];

const ASSET_SLOTS: readonly { symbol: string; custodyIdx: number; oracleIdx: number }[] = [
  { symbol: "SOL", custodyIdx: 0, oracleIdx: 4 },
  { symbol: "ETH", custodyIdx: 1, oracleIdx: 5 },
  { symbol: "BTC", custodyIdx: 2, oracleIdx: 6 },
];

function readU64LE(data: Uint8Array, offset: number): bigint {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return view.getBigUint64(offset, true);
}

function readU128LE(data: Uint8Array, offset: number): bigint {
  return readU64LE(data, offset) + (readU64LE(data, offset + 8) << 64n);
}

function bytesHex(data: Uint8Array, start: number, len: number): string {
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += (data[start + i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

interface DecodedOracle {
  priceRaw: bigint;
  decimals: number;
  priceUsd: string;
  observedAt: UnixMs;
}

function decodeDovesOracle(data: Uint8Array, now: UnixMs): DecodedOracle | null {
  if (data.length < 185) return null;
  if (bytesHex(data, 0, 8) !== DOVES_DISC_HEX) return null;
  const priceRaw = readU64LE(data, 168);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const expo = view.getInt8(176);
  const tsSec = Number(view.getBigInt64(177, true));
  if (priceRaw <= 0n || expo > 0 || expo < -18) return null;
  if (!Number.isSafeInteger(tsSec) || tsSec <= 0) return null;
  const tsMs = tsSec * 1_000;
  if (now - tsMs > MAX_ORACLE_AGE_MS || tsMs - now > MAX_ORACLE_FUTURE_MS) return null;
  const decimals = -expo;
  return {
    priceRaw,
    decimals,
    priceUsd: toDecimalString(priceRaw, decimals),
    observedAt: unixMs(tsMs),
  };
}

interface DecodedCustody {
  decimals: number;
  allowIncrease: boolean;
  owned: bigint;
  locked: bigint;
  increaseBps: number;
  hourlyBorrowBps: number | null;
}

function computeHourlyBorrowBps(
  owned: bigint,
  locked: bigint,
  debtScaled: bigint,
  minRateBps: number,
  maxRateBps: number,
  targetRateBps: number,
  targetUtilScaled: bigint,
): number | null {
  const debtTokens = debtScaled / ONE_E9;
  const denom = owned + debtTokens;
  if (denom <= 0n) return null;
  const num = locked + debtTokens;
  const util = Math.min(1, Math.max(0, Number(num) / Number(denom)));
  const targetUtil = Number(targetUtilScaled) / 1e9;
  if (!Number.isFinite(targetUtil) || targetUtil <= 0 || targetUtil >= 1) return null;
  const yearlyBps =
    util <= targetUtil
      ? minRateBps + (targetRateBps - minRateBps) * (util / targetUtil)
      : targetRateBps + (maxRateBps - targetRateBps) * ((util - targetUtil) / (1 - targetUtil));
  const hourly = yearlyBps / HOURS_PER_YEAR;
  return Number.isFinite(hourly) && hourly >= 0 ? Math.round(hourly * 10_000) / 10_000 : null;
}

function decodeCustody(data: Uint8Array): DecodedCustody | null {
  if (data.length < 1020) return null;
  const decimals = data[104] ?? 0;
  if (decimals > 18) return null;
  const allowIncrease = (data[202] ?? 0) !== 0;
  const owned = readU64LE(data, 222);
  const locked = readU64LE(data, 230);
  const increaseBps = Number(readU64LE(data, 296));
  const minRate = Number(readU64LE(data, 352));
  const maxRate = Number(readU64LE(data, 360));
  const targetRate = Number(readU64LE(data, 368));
  const targetUtil = readU64LE(data, 376);
  const debt = readU128LE(data, 1004);
  const hourlyBorrowBps = computeHourlyBorrowBps(
    owned,
    locked,
    debt,
    minRate,
    maxRate,
    targetRate,
    targetUtil,
  );
  return { decimals, allowIncrease, owned, locked, increaseBps, hourlyBorrowBps };
}

/** Decodes the 7 batched Jupiter Perps on-chain accounts into normalized `PerpsMarket[]`. */
export function decodeJupiterPerpsAccounts(
  accounts: readonly (AccountInfo | null)[],
  now: UnixMs,
): PerpsMarket[] | null {
  if (accounts.length < 7) return null;
  const markets: PerpsMarket[] = [];

  for (const slot of ASSET_SLOTS) {
    const custodyAcc = accounts[slot.custodyIdx];
    const oracleAcc = accounts[slot.oracleIdx];
    if (custodyAcc == null || oracleAcc == null) continue;
    const custody = decodeCustody(custodyAcc.data);
    const oracle = decodeDovesOracle(oracleAcc.data, now);
    if (custody === null || oracle === null || !custody.allowIncrease) continue;

    // Open interest USD = (locked / 10^custody.decimals) * (priceRaw / 10^oracle.decimals)
    const oiScale = custody.decimals + oracle.decimals;
    const oiUsdRaw = (custody.locked * oracle.priceRaw * 1_000_000n) / 10n ** BigInt(oiScale);
    const openInterestUsd = oiUsdRaw > 0n ? toDecimalString(oiUsdRaw, 6) : null;

    markets.push({
      symbol: slot.symbol,
      venue: "jupiter_perps",
      markPriceUsd: oracle.priceUsd,
      indexPriceUsd: oracle.priceUsd,
      fundingRateHourlyBps: custody.hourlyBorrowBps,
      openInterestUsd,
      maxLeverage: JUP_TRADING_MAX_LEVERAGE,
      minLeverage: 1.1,
      leverageStep: 0.01,
      minNotionalUsd: "10",
      takerFeeBps:
        Number.isFinite(custody.increaseBps) && custody.increaseBps >= 0
          ? custody.increaseBps
          : null,
      maintenanceMarginBps: JUP_MAINT_MARGIN_BPS,
      observedAt: oracle.observedAt,
      source: { venue: "jupiter_perps", endpoint: "solana on-chain jlp custody + doves oracle" },
    });
  }

  return markets.length > 0 ? markets : null;
}

/** Direct JSON-RPC `getMultipleAccounts` fetch helper for fallback RPC URLs. */
async function fetchAccountsViaUrl(
  fetchFn: FetchFn,
  rpcUrl: string,
  signal: AbortSignal,
): Promise<(AccountInfo | null)[] | null> {
  const res = await fetchFn(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getMultipleAccounts",
      params: [JUPITER_ONCHAIN_ACCOUNTS, { encoding: "base64", commitment: "confirmed" }],
    }),
    signal,
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    result?: {
      value?: ({
        data?: [string, string];
        owner?: string;
        lamports?: number;
        executable?: boolean;
      } | null)[];
    };
  };
  const values = json.result?.value;
  if (!Array.isArray(values) || values.length < 7) return null;
  return values.map((v, i) => {
    if (v == null || !Array.isArray(v.data) || typeof v.data[0] !== "string") return null;
    const buf = Buffer.from(v.data[0], "base64");
    const data = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    return {
      address: JUPITER_ONCHAIN_ACCOUNTS[i] as Address,
      owner: (v.owner ?? "") as Address,
      lamports: toLamports(BigInt(v.lamports ?? 0)),
      executable: Boolean(v.executable),
      data,
      space: BigInt(data.length),
    };
  });
}

/** Loads Jupiter Perps markets on-chain via injected `Rpc` with optional fallback RPC URL. */
export async function loadJupiterPerpsOnChain(params: {
  rpc?: Pick<Rpc, "getMultipleAccounts">;
  fetchFn: FetchFn;
  fallbackRpcUrl?: string;
  now: UnixMs;
  signal: AbortSignal;
}): Promise<PerpsMarket[] | null> {
  if (params.rpc !== undefined) {
    try {
      const accounts = await params.rpc.getMultipleAccounts(JUPITER_ONCHAIN_ACCOUNTS);
      const parsed = decodeJupiterPerpsAccounts(accounts, params.now);
      if (parsed !== null) return parsed;
    } catch {
      // Fall through to fallback RPC URL if configured.
    }
  }
  if (params.fallbackRpcUrl !== undefined) {
    try {
      const accounts = await fetchAccountsViaUrl(
        params.fetchFn,
        params.fallbackRpcUrl,
        params.signal,
      );
      if (accounts !== null) return decodeJupiterPerpsAccounts(accounts, params.now);
    } catch {
      return null;
    }
  }
  return null;
}
