/**
 * Venue instruction builders for on-chain Solana Perps transactions:
 * - Pacifica USDC vault deposit
 * - Jupiter Perps keeper increase/decrease market requests
 * - Phoenix Perps Ember deposit and cross-margin deposit/withdraw
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { FetchFn } from "@upb/core/model/runtime";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import {
  createDecreasePositionMarketRequestIx,
  createIncreasePositionMarketRequestIx,
  JUPITER_USDC_MINT,
  jupiterPerpsMarket,
} from "@upb/solana/perps/jupiter-perps";
import { PACIFICA_MIN_DEPOSIT_RAW, pacificaDepositIx } from "@upb/solana/perps/pacifica";
import {
  emberWithdrawIx,
  PHOENIX_USD_MINT,
  PHOENIX_USDC_MINT,
  type PhoenixExchangeKeys,
  phoenixWithdrawFundsIx,
} from "@upb/solana/perps/phoenix-perps";
import { deriveAta } from "@upb/solana/tx/ata";
import { createAtaIdempotent } from "@upb/solana/tx/builders";
import type { Address, Ix, Rpc } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import { validatePerpsOrder } from "./guardrails";
import { buildBulkVaultInstructions } from "./order-build-bulk";
import { buildGmtradeInstructions } from "./order-build-gmtrade";
import type { PerpsOrderBuildRequest, PerpsOrderReview } from "./order-types";
import type { PerpsGuardrailConfig } from "./types";
import { type PerpsVenueRegistry, PHOENIX_BASE_URL } from "./venues";

function randomU64(random: RandomFn): bigint {
  const bytes = random(8);
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(0, true);
}

function parseUsdRaw(text: string | undefined): bigint | null {
  if (text === undefined) return null;
  const res = parseDecimal(text.trim(), 6, "refuse");
  return res.ok && res.value > 0n ? res.value : null;
}

async function fetchPhoenixKeys(
  fetchFn: FetchFn,
  baseUrl: string,
  signal: AbortSignal,
): Promise<PhoenixExchangeKeys> {
  const res = await fetchFn(`${baseUrl}/v1/view/exchange/keys`, {
    headers: { accept: "application/json" },
    signal,
  });
  if (!res.ok) throw new ApiError("upstream_unavailable", "Phoenix exchange keys unavailable");
  const j = (await res.json()) as Record<string, unknown>;
  const idx = Array.isArray(j["globalTraderIndex"]) ? j["globalTraderIndex"] : null;
  const buf = Array.isArray(j["activeTraderBuffer"]) ? j["activeTraderBuffer"] : null;
  if (
    idx === null ||
    buf === null ||
    typeof j["perpAssetMap"] !== "string" ||
    typeof j["withdrawQueue"] !== "string"
  ) {
    throw new ApiError("upstream_unavailable", "Malformed Phoenix exchange keys");
  }
  return {
    globalTraderIndex: idx.map((a) => String(a) as Address),
    activeTraderBuffer: buf.map((a) => String(a) as Address),
    perpAssetMap: j["perpAssetMap"] as Address,
    withdrawQueue: j["withdrawQueue"] as Address,
  };
}

export async function buildVenueInstructions(params: {
  readonly req: PerpsOrderBuildRequest;
  readonly symbolUpper: string;
  readonly walletAddr: Address;
  readonly now: UnixMs;
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsGuardrailConfig;
  readonly fetchFn: FetchFn;
  readonly rpc?: Pick<Rpc, "getMultipleAccounts">;
  readonly random: RandomFn;
  readonly phoenixBaseUrl?: string;
  readonly signal: AbortSignal;
}): Promise<{ venueIxs: readonly Ix[]; review: PerpsOrderReview }> {
  const { req, symbolUpper, walletAddr, now, venues, config, fetchFn, rpc, random, signal } =
    params;

  if (req.venue === "bulk" && (req.action === "deposit" || req.action === "withdraw")) {
    return buildBulkVaultInstructions({ req, walletAddr });
  }

  if (req.venue === "gmtrade" && (req.action === "open" || req.action === "close")) {
    return buildGmtradeInstructions({
      req,
      symbolUpper,
      walletAddr,
      now,
      venues,
      config,
      ...(rpc === undefined ? {} : { rpc }),
      random,
      signal,
    });
  }

  if (req.venue === "pacifica" && req.action === "deposit") {
    const amountRaw = parseUsdRaw(req.collateralUsd);
    if (amountRaw === null || amountRaw < PACIFICA_MIN_DEPOSIT_RAW) {
      throw new ApiError("bad_request", "Pacifica deposit must be at least 10 USDC");
    }
    const ix = await pacificaDepositIx(walletAddr, amountRaw);
    const amt = toDecimalString(amountRaw, 6);
    return {
      venueIxs: [ix],
      review: {
        venue: "pacifica",
        action: "deposit",
        symbol: "USDC",
        side: null,
        collateralUsd: amt,
        sizeUsd: amt,
        sizeBase: null,
        leverage: null,
        entryPriceUsd: null,
        estFeeUsd: "0",
        estLiquidationPriceUsd: null,
        summary: `Deposit $${amt} USDC into Pacifica vault`,
      },
    };
  }

  if (req.venue === "jupiter_perps" && (req.action === "open" || req.action === "close")) {
    const jupMarket = jupiterPerpsMarket(symbolUpper);
    if (jupMarket === null) {
      throw new ApiError("not_found", `Jupiter Perps does not list ${symbolUpper}`);
    }
    const venueRes = await venues.fetchVenue("jupiter_perps", signal);
    if (!venueRes.ok) throw new ApiError("upstream_unavailable", "Jupiter Perps state unavailable");
    const live = venueRes.markets.find((m) => m.symbol === symbolUpper);
    if (live === undefined) {
      throw new ApiError("not_found", `Jupiter Perps ${symbolUpper} unavailable`);
    }
    const mark6 = parseDecimal(live.markPriceUsd, 6, "truncate");
    if (!mark6.ok || mark6.value <= 0n) {
      throw new ApiError("upstream_unavailable", "Bad mark price");
    }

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
          venue: "jupiter_perps",
        },
        live,
        config,
        now,
      );
      if (!checked.ok) throw new ApiError("policy_refused", checked.reason, { code: checked.code });
      const sizeUsdDelta = parseDecimal(checked.preview.sizeUsd, 6, "truncate");
      const collateralRaw = parseUsdRaw(checked.preview.collateralUsd);
      if (!sizeUsdDelta.ok || collateralRaw === null) {
        throw new ApiError("bad_request", "Bad amounts");
      }
      const priceSlippage =
        req.side === "long" ? (mark6.value * 101n) / 100n : (mark6.value * 99n) / 100n;
      const jupMinOut =
        req.side === "long"
          ? (collateralRaw * 10n ** BigInt(jupMarket.decimals) * 985n) / (priceSlippage * 1000n)
          : null;
      const { ix } = await createIncreasePositionMarketRequestIx({
        owner: walletAddr,
        market: jupMarket,
        side: req.side,
        sizeUsdDelta: sizeUsdDelta.value,
        collateralTokenDelta: collateralRaw,
        priceSlippage,
        jupiterMinimumOut: jupMinOut !== null && jupMinOut > 0n ? jupMinOut : null,
        counter: randomU64(random),
      });
      return {
        venueIxs: [ix],
        review: {
          venue: "jupiter_perps",
          action: "open",
          symbol: symbolUpper,
          side: req.side,
          collateralUsd: checked.preview.collateralUsd,
          sizeUsd: checked.preview.sizeUsd,
          sizeBase: null,
          leverage: req.leverage,
          entryPriceUsd: checked.preview.entryPriceUsd,
          estFeeUsd: checked.preview.estFeeUsd,
          estLiquidationPriceUsd: checked.preview.estLiquidationPriceUsd,
          summary: `Jupiter Perps ${req.side} ${symbolUpper} ${req.leverage}x ($${checked.preview.sizeUsd})`,
        },
      };
    }

    if (req.side === undefined) throw new ApiError("bad_request", "close requires side");
    const priceSlippage =
      req.side === "long" ? (mark6.value * 99n) / 100n : (mark6.value * 101n) / 100n;
    const ownerUsdcAta = await deriveAta(walletAddr, JUPITER_USDC_MINT, TOKEN_PROGRAM);
    const { ix } = await createDecreasePositionMarketRequestIx({
      owner: walletAddr,
      market: jupMarket,
      side: req.side,
      priceSlippage,
      counter: randomU64(random),
      entirePosition: true,
    });
    return {
      venueIxs: [
        createAtaIdempotent({
          payer: walletAddr,
          ata: ownerUsdcAta,
          owner: walletAddr,
          mint: JUPITER_USDC_MINT,
          tokenProgram: TOKEN_PROGRAM,
        }),
        ix,
      ],
      review: {
        venue: "jupiter_perps",
        action: "close",
        symbol: symbolUpper,
        side: req.side,
        collateralUsd: null,
        sizeUsd: null,
        sizeBase: null,
        leverage: null,
        entryPriceUsd: live.markPriceUsd,
        estFeeUsd: null,
        estLiquidationPriceUsd: null,
        summary: `Close Jupiter Perps ${req.side} ${symbolUpper} position`,
      },
    };
  }

  if (req.venue === "phoenix" && req.action === "withdraw") {
    const amountRaw = parseUsdRaw(req.collateralUsd);
    if (amountRaw === null || amountRaw < 1_000_000n) {
      throw new ApiError("bad_request", "Phoenix amount must be at least 1 USDC");
    }
    const keys = await fetchPhoenixKeys(fetchFn, params.phoenixBaseUrl ?? PHOENIX_BASE_URL, signal);
    const [phUsdAta, usdcAta] = await Promise.all([
      deriveAta(walletAddr, PHOENIX_USD_MINT, TOKEN_PROGRAM),
      deriveAta(walletAddr, PHOENIX_USDC_MINT, TOKEN_PROGRAM),
    ]);
    const ixs: Ix[] = [
      createAtaIdempotent({
        payer: walletAddr,
        ata: phUsdAta,
        owner: walletAddr,
        mint: PHOENIX_USD_MINT,
        tokenProgram: TOKEN_PROGRAM,
      }),
      createAtaIdempotent({
        payer: walletAddr,
        ata: usdcAta,
        owner: walletAddr,
        mint: PHOENIX_USDC_MINT,
        tokenProgram: TOKEN_PROGRAM,
      }),
      await phoenixWithdrawFundsIx(walletAddr, amountRaw, keys),
      await emberWithdrawIx(walletAddr, amountRaw),
    ];
    const amt = toDecimalString(amountRaw, 6);
    return {
      venueIxs: ixs,
      review: {
        venue: "phoenix",
        action: "withdraw",
        symbol: "USDC",
        side: null,
        collateralUsd: amt,
        sizeUsd: amt,
        sizeBase: null,
        leverage: null,
        entryPriceUsd: null,
        estFeeUsd: "0",
        estLiquidationPriceUsd: null,
        summary: `Withdraw $${amt} USDC on Phoenix Perps`,
      },
    };
  }

  throw new ApiError("bad_request", `Unsupported ${req.action} action for venue ${req.venue}`);
}
