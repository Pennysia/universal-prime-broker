/**
 * Bulk.trade on-chain USDC vault deposit and withdrawal-intent instruction builder.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import { ApiError } from "@upb/core/model/errors";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import {
  BULK_MIN_DEPOSIT_RAW,
  BULK_USDC_MINT,
  bulkDepositIx,
  bulkWithdrawIntentIx,
} from "@upb/solana/perps/bulk";
import { deriveAta } from "@upb/solana/tx/ata";
import { createAtaIdempotent } from "@upb/solana/tx/builders";
import type { Address, Ix } from "@upb/solana/types";
import type { PerpsOrderBuildRequest, PerpsOrderReview } from "./order-types";

export async function buildBulkVaultInstructions(params: {
  readonly req: PerpsOrderBuildRequest;
  readonly walletAddr: Address;
}): Promise<{ venueIxs: Ix[]; review: PerpsOrderReview }> {
  const { req, walletAddr } = params;
  const parsed =
    req.collateralUsd !== undefined ? parseDecimal(req.collateralUsd.trim(), 6, "refuse") : null;
  if (parsed === null || !parsed.ok || parsed.value < BULK_MIN_DEPOSIT_RAW) {
    throw new ApiError("bad_request", "Bulk amount must be at least 1 USDC");
  }
  const amountRaw = parsed.value;
  const amt = toDecimalString(amountRaw, 6);
  const ixs: Ix[] = [];
  if (req.action === "withdraw") {
    const ownerUsdcAta = await deriveAta(walletAddr, BULK_USDC_MINT, TOKEN_PROGRAM);
    ixs.push(
      createAtaIdempotent({
        payer: walletAddr,
        ata: ownerUsdcAta,
        owner: walletAddr,
        mint: BULK_USDC_MINT,
        tokenProgram: TOKEN_PROGRAM,
      }),
    );
    ixs.push(await bulkWithdrawIntentIx(walletAddr, amountRaw));
  } else {
    ixs.push(await bulkDepositIx(walletAddr, amountRaw));
  }
  return {
    venueIxs: ixs,
    review: {
      venue: "bulk",
      action: req.action,
      symbol: "USDC",
      side: null,
      collateralUsd: amt,
      sizeUsd: amt,
      sizeBase: null,
      leverage: null,
      entryPriceUsd: null,
      estFeeUsd: "0",
      estLiquidationPriceUsd: null,
      summary: `${req.action === "deposit" ? "Deposit" : "Withdraw"} $${amt} USDC on Bulk`,
    },
  };
}
