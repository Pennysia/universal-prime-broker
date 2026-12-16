/**
 * Bulk.trade off-chain signing message builder for `open` and `close` market orders.
 * Produces canonical `bulk-keychain` Base58 wallet-signing bytes (`x-bulk-sig-mode: base58`)
 * stored verbatim in the order ticket so submit verifies exact bytes (Rule 4).
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import {
  BULK_DOMAIN_MAINNET,
  BULK_MIN_DEPOSIT_RAW,
  BULK_USDC_MINT,
  buildBulkMarketOrder,
  bulkDepositIx,
  bulkWithdrawIntentIx,
} from "@upb/solana/perps/bulk";
import { deriveAta } from "@upb/solana/tx/ata";
import { createAtaIdempotent } from "@upb/solana/tx/builders";
import type { Address, Ix } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import { bulkBookSymbol } from "./adapters/bulk";
import { validatePerpsOrder } from "./guardrails";
import type {
  PerpsOrderBuildRequest,
  PerpsOrderReview,
  StoredSignableMessage,
} from "./order-types";
import type { PerpsGuardrailConfig } from "./types";
import type { PerpsVenueRegistry } from "./venues";

const DEFAULT_BULK_SLIPPAGE_BPS = "100"; // 1% adverse execution cap

function randomSubMsNanos(random: RandomFn): bigint {
  const bytes = random(4);
  const raw = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  return BigInt(raw % 1_000_000);
}

/** Quantizes USD notional / mark price down to an exact integer multiple of Bulk's `sizeIncrement`. */
export function quantizeBulkBase(
  sizeE6: bigint,
  markE6: bigint,
  lotSize: string | null | undefined,
): string | null {
  if (sizeE6 <= 0n || markE6 <= 0n) return null;
  if (lotSize != null && lotSize.trim() !== "") {
    const lotE8 = parseDecimal(lotSize.trim(), 8, "truncate");
    if (lotE8.ok && lotE8.value > 0n) {
      const rawE8 = (sizeE6 * 100_000_000n) / markE6;
      const lots = rawE8 / lotE8.value;
      if (lots <= 0n) return null;
      return toDecimalString(lots * lotE8.value, 8);
    }
  }
  const baseE4 = (sizeE6 * 10_000n) / markE6;
  return baseE4 > 0n ? toDecimalString(baseE4, 4) : null;
}

export async function buildBulkMessages(params: {
  readonly req: PerpsOrderBuildRequest;
  readonly symbolUpper: string;
  readonly now: UnixMs;
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsGuardrailConfig;
  readonly random: RandomFn;
  readonly signal: AbortSignal;
}): Promise<{ messages: StoredSignableMessage[]; review: PerpsOrderReview }> {
  const { req, symbolUpper, now, venues, config, random, signal } = params;
  const venueRes = await venues.fetchVenue("bulk", signal);
  if (!venueRes.ok) throw new ApiError("upstream_unavailable", "Bulk markets unavailable");
  const market = venueRes.markets.find((m) => m.symbol === symbolUpper);
  if (market === undefined) {
    throw new ApiError("not_found", `Bulk market ${symbolUpper} not found`);
  }

  const bulkSymbol = bulkBookSymbol(symbolUpper);
  const walletAddr = req.wallet as Address;
  const nonce = BigInt(now) * 1_000_000n + randomSubMsNanos(random);

  if (req.action === "open") {
    if (req.side === undefined || req.collateralUsd === undefined || req.leverage === undefined) {
      throw new ApiError("bad_request", "open requires side, collateralUsd, and leverage");
    }
    const checked = validatePerpsOrder(
      {
        symbol: symbolUpper,
        side: req.side,
        collateralUsd: req.collateralUsd,
        leverage: req.leverage,
        venue: "bulk",
      },
      market,
      config,
      now,
    );
    if (!checked.ok) throw new ApiError("policy_refused", checked.reason, { code: checked.code });

    const sizeE6 = parseDecimal(checked.preview.sizeUsd, 6, "truncate");
    const markE6 = parseDecimal(market.markPriceUsd, 6, "truncate");
    if (!sizeE6.ok || !markE6.ok || markE6.value <= 0n) {
      throw new ApiError("upstream_unavailable", "Invalid Bulk mark price");
    }
    const quantized = quantizeBulkBase(sizeE6.value, markE6.value, market.lotSize);
    const sizeBase = req.sizeBase?.trim() || quantized;
    if (sizeBase === null) {
      throw new ApiError("bad_request", `Order size is below Bulk lot size for ${bulkSymbol}`);
    }

    const prepared = buildBulkMarketOrder({
      symbol: bulkSymbol,
      isBuy: req.side === "long",
      size: sizeBase,
      reduceOnly: false,
      isolated: false,
      slippageBps: DEFAULT_BULK_SLIPPAGE_BPS,
      nonce,
      account: walletAddr,
      domain: BULK_DOMAIN_MAINNET,
    });
    if (prepared === null) throw new ApiError("bad_request", "Cannot encode Bulk market order");

    const msg: StoredSignableMessage = {
      id: "m1",
      type: "bulk_market_order",
      signingBytes: prepared.base58SigningBytes,
      signingBytesB64: Buffer.from(prepared.base58SigningBytes).toString("base64"),
      summary: `Open ${req.side} ${sizeBase} ${bulkSymbol} (~$${checked.preview.sizeUsd})`,
      endpoint: "/order",
      bulkBody: { wireAction: prepared.wireAction, nonceStr: prepared.nonceStr },
      sigMode: "base58",
    };
    return {
      messages: [msg],
      review: {
        venue: "bulk",
        action: "open",
        symbol: symbolUpper,
        side: req.side,
        collateralUsd: checked.preview.collateralUsd,
        sizeUsd: checked.preview.sizeUsd,
        sizeBase,
        leverage: req.leverage,
        entryPriceUsd: checked.preview.entryPriceUsd,
        estFeeUsd: checked.preview.estFeeUsd,
        estLiquidationPriceUsd: checked.preview.estLiquidationPriceUsd,
        summary: `Bulk ${req.side} ${bulkSymbol} ${req.leverage}x ($${checked.preview.sizeUsd})`,
      },
    };
  }

  if (req.side === undefined || !req.sizeBase?.trim()) {
    throw new ApiError("bad_request", "close requires side and sizeBase");
  }
  const sizeBase = req.sizeBase.trim();
  const prepared = buildBulkMarketOrder({
    symbol: bulkSymbol,
    isBuy: req.side === "short", // closing a short buys; closing a long sells
    size: sizeBase,
    reduceOnly: true,
    isolated: req.isolated ?? false,
    slippageBps: DEFAULT_BULK_SLIPPAGE_BPS,
    nonce,
    account: walletAddr,
    domain: BULK_DOMAIN_MAINNET,
  });
  if (prepared === null) throw new ApiError("bad_request", "Cannot encode Bulk close order");

  const msg: StoredSignableMessage = {
    id: "m1",
    type: "bulk_market_order",
    signingBytes: prepared.base58SigningBytes,
    signingBytesB64: Buffer.from(prepared.base58SigningBytes).toString("base64"),
    summary: `Close ${req.side} ${sizeBase} ${bulkSymbol} (reduce-only)`,
    endpoint: "/order",
    bulkBody: { wireAction: prepared.wireAction, nonceStr: prepared.nonceStr },
    sigMode: "base58",
  };
  return {
    messages: [msg],
    review: {
      venue: "bulk",
      action: "close",
      symbol: symbolUpper,
      side: req.side,
      collateralUsd: null,
      sizeUsd: null,
      sizeBase,
      leverage: null,
      entryPriceUsd: market.markPriceUsd,
      estFeeUsd: null,
      estLiquidationPriceUsd: null,
      summary: `Close Bulk ${req.side} ${sizeBase} ${bulkSymbol}`,
    },
  };
}

/** Builds Bulk.trade on-chain USDC vault deposit or withdrawal-intent instructions. */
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
