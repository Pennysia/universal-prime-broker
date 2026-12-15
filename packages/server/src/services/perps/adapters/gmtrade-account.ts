/**
 * On-chain GMTrade (`gmsol_store`) open position reader for `GET /api/v1/perps/account`.
 * Derives `Position` PDAs for top liquid GMTrade markets (USDC collateral, long & short),
 * reads them in a single batched `getMultipleAccounts` RPC call, and fails closed on RPC error.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import {
  decodeGmtradePosition,
  deriveGmtradePositionAddress,
  GMTRADE_USDC_MINT,
} from "@upb/solana/perps/gmtrade-state";
import type { AccountInfo, Address, Rpc } from "@upb/solana/types";
import type { VenueAccountResult } from "../account-parse";
import type { PerpsAccountPosition, PerpsMarket } from "../types";

const MAX_MARKETS_TO_SCAN = 20;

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

  const scannable = markets
    .filter((m): m is PerpsMarket & { readonly marketTokenMint: string } =>
      Boolean(m.marketTokenMint),
    )
    .slice(0, MAX_MARKETS_TO_SCAN);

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

  const slots: { readonly market: PerpsMarket; readonly isLong: boolean; readonly pda: Address }[] =
    [];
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
    accounts = await rpc.getMultipleAccounts(slots.map((s) => s.pda));
  } catch {
    return {
      status: { venue: "gmtrade", ok: false, reason: "unreachable" },
      collateralE6: 0n,
      unrealizedPnlE6: 0n,
      positions: [],
    };
  }

  const positions: PerpsAccountPosition[] = [];
  let totalCollateralE6 = 0n;

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i];
    const acc = accounts[i];
    if (slot === undefined || acc == null) continue;
    const decoded = decodeGmtradePosition(acc.data);
    if (decoded === null || decoded.sizeInUsdE20 <= 0n) continue;

    const collateralE6 = decoded.collateralAmount;
    totalCollateralE6 += collateralE6;
    const sizeUsdE6 = decoded.sizeInUsdE20 / 10n ** 14n;
    const markE6 = parseDecimal(slot.market.markPriceUsd, 6, "truncate");
    const sizeBase =
      markE6.ok && markE6.value > 0n
        ? toDecimalString((sizeUsdE6 * 100_000_000n) / markE6.value, 8)
        : toDecimalString(decoded.sizeInTokens, 9);
    const entryPriceUsd =
      decoded.sizeInTokens > 0n
        ? toDecimalString((sizeUsdE6 * 1_000_000_000n) / decoded.sizeInTokens, 6)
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
