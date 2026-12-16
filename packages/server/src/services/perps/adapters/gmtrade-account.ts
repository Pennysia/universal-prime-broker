/**
 * On-chain GMTrade (`gmsol_store`) open position reader for `GET /api/v1/perps/account`.
 * Derives `Position` PDAs for all listed GMTrade markets (USDC collateral, long & short),
 * reads them in chunked `getMultipleAccounts` RPC batches, and resolves true index-mint decimals
 * for any open positions so entry price and base size are exact across 6/8/9-decimal assets.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import {
  decodeGmtradeMarketMeta,
  decodeGmtradePosition,
  deriveGmtradeMarketAddress,
  deriveGmtradePositionAddress,
  GMTRADE_USDC_MINT,
} from "@upb/solana/perps/gmtrade-state";
import type { AccountInfo, Address, Rpc } from "@upb/solana/types";
import type { VenueAccountResult } from "../account-parse";
import type { PerpsAccountPosition, PerpsMarket } from "../types";

const RPC_BATCH_SIZE = 100;
const SPL_MINT_DECIMALS_OFFSET = 44;
const SPL_MINT_MIN_BYTES = 45;

async function fetchAccountsChunked(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  addrs: readonly Address[],
): Promise<(AccountInfo | null)[]> {
  if (addrs.length === 0) return [];
  const chunks: Address[][] = [];
  for (let i = 0; i < addrs.length; i += RPC_BATCH_SIZE) {
    chunks.push(addrs.slice(i, i + RPC_BATCH_SIZE) as Address[]);
  }
  const results = await Promise.all(chunks.map((c) => rpc.getMultipleAccounts(c)));
  return results.flat();
}

export async function loadGmtradeAccount(params: {
  readonly wallet: Address;
  readonly markets: readonly PerpsMarket[];
  readonly rpc?: Pick<Rpc, "getMultipleAccounts">;
}): Promise<VenueAccountResult> {
  const { wallet, markets, rpc } = params;
  if (rpc === undefined) {
    return {
      status: {
        venue: "gmtrade",
        ok: true,
        initialized: false,
        collateralUsd: "0",
        unrealizedPnlUsd: "0",
        positionCount: 0,
      },
      collateralE6: 0n,
      unrealizedPnlE6: 0n,
      positions: [],
    };
  }

  const scannable = markets.filter((m): m is PerpsMarket & { readonly marketTokenMint: string } =>
    Boolean(m.marketTokenMint),
  );

  if (scannable.length === 0) {
    return {
      status: {
        venue: "gmtrade",
        ok: true,
        initialized: false,
        collateralUsd: "0",
        unrealizedPnlUsd: "0",
        positionCount: 0,
      },
      collateralE6: 0n,
      unrealizedPnlE6: 0n,
      positions: [],
    };
  }

  const slots: {
    readonly market: PerpsMarket & { readonly marketTokenMint: string };
    readonly isLong: boolean;
    readonly pda: Address;
  }[] = [];
  for (const market of scannable) {
    const mint = market.marketTokenMint as Address;
    const [longPda, shortPda] = await Promise.all([
      deriveGmtradePositionAddress(wallet, mint, GMTRADE_USDC_MINT, true),
      deriveGmtradePositionAddress(wallet, mint, GMTRADE_USDC_MINT, false),
    ]);
    slots.push({ market, isLong: true, pda: longPda });
    slots.push({ market, isLong: false, pda: shortPda });
  }

  let accounts: readonly (AccountInfo | null)[];
  try {
    accounts = await fetchAccountsChunked(
      rpc,
      slots.map((s) => s.pda),
    );
  } catch {
    return {
      status: { venue: "gmtrade", ok: false, reason: "unreachable" },
      collateralE6: 0n,
      unrealizedPnlE6: 0n,
      positions: [],
    };
  }

  const matched: {
    readonly slot: (typeof slots)[number];
    readonly decoded: NonNullable<ReturnType<typeof decodeGmtradePosition>>;
  }[] = [];
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i];
    const acc = accounts[i];
    if (slot === undefined || acc == null) continue;
    const decoded = decodeGmtradePosition(acc.data);
    if (decoded === null || decoded.sizeInUsdE20 <= 0n) continue;
    matched.push({ slot, decoded });
  }

  // Resolve true index-token decimals only for markets with open positions (0 RPC calls when flat).
  const decimalsByMarketMint = new Map<string, number>();
  if (matched.length > 0) {
    const uniqueMints = [...new Set(matched.map((m) => m.slot.market.marketTokenMint))];
    try {
      const marketPdas = await Promise.all(
        uniqueMints.map((mint) => deriveGmtradeMarketAddress(mint as Address)),
      );
      const marketAccs = await fetchAccountsChunked(rpc, marketPdas);
      const indexMints: { readonly marketMint: string; readonly indexMint: Address }[] = [];
      for (let i = 0; i < uniqueMints.length; i += 1) {
        const marketMint = uniqueMints[i];
        const marketAcc = marketAccs[i];
        if (marketMint === undefined || marketAcc == null) continue;
        const meta = decodeGmtradeMarketMeta(marketAcc.data);
        if (meta !== null) {
          indexMints.push({ marketMint, indexMint: meta.indexTokenMint });
        }
      }
      if (indexMints.length > 0) {
        const mintAccs = await fetchAccountsChunked(
          rpc,
          indexMints.map((m) => m.indexMint),
        );
        for (let i = 0; i < indexMints.length; i += 1) {
          const entry = indexMints[i];
          const info = mintAccs[i];
          if (entry !== undefined && info != null && info.data.length >= SPL_MINT_MIN_BYTES) {
            const dec = info.data[SPL_MINT_DECIMALS_OFFSET];
            if (dec !== undefined && dec <= 18) {
              decimalsByMarketMint.set(entry.marketMint, dec);
            }
          }
        }
      }
    } catch {
      // Fall back to mark-price implied base sizing if optional metadata lookup fails.
    }
  }

  const positions: PerpsAccountPosition[] = [];
  let totalCollateralE6 = 0n;

  for (const { slot, decoded } of matched) {
    const collateralE6 = decoded.collateralAmount;
    totalCollateralE6 += collateralE6;
    const sizeUsdE6 = decoded.sizeInUsdE20 / 10n ** 14n;
    const indexDec = decimalsByMarketMint.get(slot.market.marketTokenMint);
    const markE6 = parseDecimal(slot.market.markPriceUsd, 6, "truncate");
    const sizeBase =
      indexDec !== undefined
        ? toDecimalString(decoded.sizeInTokens, indexDec)
        : markE6.ok && markE6.value > 0n
          ? toDecimalString((sizeUsdE6 * 100_000_000n) / markE6.value, 8)
          : toDecimalString(decoded.sizeInTokens, 9);
    const entryPriceUsd =
      indexDec !== undefined && decoded.sizeInTokens > 0n
        ? toDecimalString((sizeUsdE6 * 10n ** BigInt(indexDec)) / decoded.sizeInTokens, 6)
        : slot.market.markPriceUsd;

    positions.push({
      venue: "gmtrade",
      symbol: slot.market.symbol,
      side: decoded.side,
      sizeBase,
      entryPriceUsd,
      markPriceUsd: slot.market.markPriceUsd,
      collateralUsd: toDecimalString(collateralE6, 6),
      unrealizedPnlUsd: null,
      fundingUsd: null,
      liquidationPriceUsd: null,
      isolated: true,
    });
  }

  return {
    status: {
      venue: "gmtrade",
      ok: true,
      initialized: positions.length > 0,
      collateralUsd: toDecimalString(totalCollateralE6, 6),
      unrealizedPnlUsd: "0",
      positionCount: positions.length,
    },
    collateralE6: totalCollateralE6,
    unrealizedPnlE6: 0n,
    positions,
  };
}
