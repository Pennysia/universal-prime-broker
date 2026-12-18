"use client";

/**
 * Guided 1-flow "Fund Margin & Open Perp" math & sequential 2-step execution orchestrator.
 * Uses exact 6-decimal USDC bigint arithmetic — never floating-point subtraction.
 */

import type { WalletBalances } from "@upb/core/contract/balances";
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { WalletSigner } from "../../lib/wallet/signing";
import {
  executePerpAction,
  type PerpExecState,
  type PerpsOrderBuildRequest,
  type PerpsOrderSubmitResponse,
} from "./perp-exec";
import { canExecutePerpsAction, type PerpsVenueId } from "./provider-groups";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDC_DECIMALS = 6;

export type MarginFundingPlan =
  | {
      readonly kind: "direct";
    }
  | {
      readonly kind: "ready";
      readonly venueMarginUsd: string;
      readonly walletUsdcUsd: string;
    }
  | {
      readonly kind: "fund_and_open";
      readonly shortfallUsd: string;
      readonly venueMarginUsd: string;
      readonly walletUsdcUsd: string;
    }
  | {
      readonly kind: "insufficient_wallet";
      readonly shortfallUsd: string;
      readonly venueMarginUsd: string;
      readonly walletUsdcUsd: string;
    };

/** Parses a non-negative USD decimal string into exact 6-decimal USDC micro-units. */
export function parseUsdcMicro(raw: string | null | undefined): bigint | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.startsWith("-")) return null;
  const parsed = parseDecimal(trimmed, USDC_DECIMALS, "truncate");
  return parsed.ok && parsed.value >= 0n ? parsed.value : null;
}

/** Formats 6-decimal micro-USDC cleanly for deposit payloads (e.g. "100" or "25.5"). */
export function formatUsdcMicro(micro: bigint): string {
  if (micro <= 0n) return "0";
  return toDecimalString(micro, USDC_DECIMALS);
}

/** Reads wallet USDC raw balance (6 decimals); null when balances have not loaded. */
export function walletUsdcBalanceRaw(balances: WalletBalances | null | undefined): bigint | null {
  if (balances === null || balances === undefined) return null;
  const map = balances.tokens as Readonly<Record<string, bigint | undefined>>;
  return map[USDC_MINT] ?? 0n;
}

/**
 * Determines whether opening a perp on `venue` can proceed directly, needs a guided
 * Deposit -> Open 2-step flow, or lacks sufficient wallet USDC.
 */
export function computeMarginFundingPlan(input: {
  readonly venue: PerpsVenueId;
  readonly requiredCollateralUsd: string;
  readonly venueCollateralUsd: string | null | undefined;
  readonly walletUsdcRaw: bigint | null;
}): MarginFundingPlan {
  if (!canExecutePerpsAction(input.venue, "deposit")) return { kind: "direct" };
  const reqMicro = parseUsdcMicro(input.requiredCollateralUsd);
  const venueMicro = parseUsdcMicro(input.venueCollateralUsd);
  if (reqMicro === null || reqMicro <= 0n || venueMicro === null || input.walletUsdcRaw === null) {
    return { kind: "direct" };
  }
  const venueMarginUsd = formatUsdcMicro(venueMicro);
  const walletUsdcUsd = formatUsdcMicro(input.walletUsdcRaw);
  if (venueMicro >= reqMicro) {
    return { kind: "ready", venueMarginUsd, walletUsdcUsd };
  }
  const shortfall = reqMicro - venueMicro;
  const shortfallUsd = formatUsdcMicro(shortfall);
  if (input.walletUsdcRaw >= shortfall) {
    return { kind: "fund_and_open", shortfallUsd, venueMarginUsd, walletUsdcUsd };
  }
  return { kind: "insufficient_wallet", shortfallUsd, venueMarginUsd, walletUsdcUsd };
}

function prefixStep(step: "1/2" | "2/2", state: PerpExecState): PerpExecState {
  if (state.phase === "building" || state.phase === "signing" || state.phase === "submitting") {
    return { ...state, label: `Step ${step}: ${state.label}` };
  }
  return state;
}

/**
 * Executes Step 1 (Deposit USDC margin) and, only if Step 1 succeeds, immediately executes
 * Step 2 (Open perp order). Fails closed if Step 1 fails or is rejected by the wallet.
 */
export async function executeFundAndOpen(
  depositReq: PerpsOrderBuildRequest,
  openReq: PerpsOrderBuildRequest,
  signer: WalletSigner,
  onState: (state: PerpExecState) => void,
  fetchFn: typeof fetch = fetch,
  onDepositSucceeded?: () => void,
): Promise<PerpsOrderSubmitResponse | null> {
  const step1 = await executePerpAction(
    depositReq,
    signer,
    (s) => {
      if (s.phase === "done") {
        onState({ phase: "building", label: "Step 1/2 funded — preparing order…" });
        return;
      }
      onState(prefixStep("1/2", s));
    },
    fetchFn,
  );
  if (step1 === null) return null;
  onDepositSucceeded?.();

  return executePerpAction(openReq, signer, (s) => onState(prefixStep("2/2", s)), fetchFn);
}

/** Builds a clean `open` request from PerpTradeBox state, returning null when inputs are incomplete. */
export function buildPerpOpenRequest(input: {
  readonly venue: PerpsVenueId;
  readonly symbol: string;
  readonly side: "long" | "short";
  readonly orderType: "market" | "limit";
  readonly limitPriceUsd: string;
  readonly tif: "GTC" | "IOC" | "ALO";
  readonly takeProfitPriceUsd: string;
  readonly stopLossPriceUsd: string;
  readonly collateralUsd: string;
  readonly leverage: number;
  readonly executionMode: "standard" | "mev_protect";
  readonly wallet: string;
}): PerpsOrderBuildRequest {
  const tp = input.takeProfitPriceUsd.trim();
  const sl = input.stopLossPriceUsd.trim();
  const lim = input.limitPriceUsd.trim();
  return {
    venue: input.venue,
    action: "open",
    symbol: input.symbol,
    side: input.side,
    orderType: input.orderType,
    ...(input.orderType === "limit" && lim !== "" ? { limitPriceUsd: lim, tif: input.tif } : {}),
    ...(tp !== "" ? { takeProfitPriceUsd: tp } : {}),
    ...(sl !== "" ? { stopLossPriceUsd: sl } : {}),
    collateralUsd: input.collateralUsd,
    leverage: input.leverage,
    executionMode: input.executionMode,
    wallet: input.wallet,
  };
}

/** Concise inline status line explaining guided Fund & Open or insufficient wallet USDC. */
export function marginFundingNotice(plan: MarginFundingPlan): string | null {
  if (plan.kind === "fund_and_open") {
    return `Venue margin $${plan.venueMarginUsd} · Wallet $${plan.walletUsdcUsd} USDC — deposits +$${plan.shortfallUsd} USDC, then opens order.`;
  }
  if (plan.kind === "insufficient_wallet") {
    return `Venue margin $${plan.venueMarginUsd} · Wallet $${plan.walletUsdcUsd} USDC (need +$${plan.shortfallUsd} USDC).`;
  }
  return null;
}

/** Resolves the primary CTA label for PerpTradeBox across connect, busy, Fund & Open, and switch states. */
export function resolvePerpCtaLabel(input: {
  readonly connected: boolean;
  readonly busy: boolean;
  readonly busyLabel: string;
  readonly perpsPaused: boolean;
  readonly loading: boolean;
  readonly sideLabel: string;
  readonly modeVerb: string;
  readonly symbol: string;
  readonly leverage: number;
  readonly activeVenueName: string | null;
  readonly canOpenVenue: boolean;
  readonly bestExecVenueName: string | null;
  readonly orderType: "market" | "limit";
  readonly hasTpsl: boolean;
  readonly fundShortfallUsd: string | null;
}): string {
  if (!input.connected) return "Sign in to trade";
  if (input.busy) return input.busyLabel;
  if (input.perpsPaused) return "Perps execution paused";
  if (input.activeVenueName === null) {
    return input.loading
      ? "Quoting live perp venues…"
      : `Enter margin to ${input.sideLabel.toLowerCase()} ${input.symbol}`;
  }
  if (input.canOpenVenue) {
    return input.fundShortfallUsd !== null
      ? `Fund $${input.fundShortfallUsd} & ${input.modeVerb} ${input.symbol} ${input.leverage}x (2 steps)`
      : `${input.modeVerb} ${input.symbol} ${input.leverage}x via ${input.activeVenueName}`;
  }
  if (input.bestExecVenueName !== null) {
    const mode = input.hasTpsl ? "TP/SL" : input.orderType === "limit" ? "Limit" : "trade";
    return `Switch to ${input.bestExecVenueName} for ${mode}`;
  }
  return `${input.activeVenueName} does not support this mode`;
}

/** Computes margin plan, user notice, and primary CTA label for PerpTradeBox in one call. */
export function resolvePerpActionModel(input: {
  readonly connected: boolean;
  readonly busy: boolean;
  readonly busyLabel: string;
  readonly perpsPaused: boolean;
  readonly loading: boolean;
  readonly sideLabel: string;
  readonly orderType: "market" | "limit";
  readonly hasTpsl: boolean;
  readonly symbol: string;
  readonly leverage: number;
  readonly collateralUsd: string;
  readonly activeVenue: PerpsVenueId | null;
  readonly activeVenueName: string | null;
  readonly canOpenVenue: boolean;
  readonly bestExecVenueName: string | null;
  readonly venueCollateralUsd: string | null;
  readonly walletUsdcRaw: bigint | null;
  readonly hasFundAndOpen: boolean;
}) {
  const fundingPlan: MarginFundingPlan =
    input.connected && input.activeVenue !== null
      ? computeMarginFundingPlan({
          venue: input.activeVenue,
          requiredCollateralUsd: input.collateralUsd,
          venueCollateralUsd: input.venueCollateralUsd,
          walletUsdcRaw: input.walletUsdcRaw,
        })
      : { kind: "direct" };
  const fundShortfallUsd =
    fundingPlan.kind === "fund_and_open" && input.hasFundAndOpen ? fundingPlan.shortfallUsd : null;
  return {
    fundingPlan,
    fundingNotice: marginFundingNotice(fundingPlan),
    fundShortfallUsd,
    ctaLabel: resolvePerpCtaLabel({
      connected: input.connected,
      busy: input.busy,
      busyLabel: input.busyLabel,
      perpsPaused: input.perpsPaused,
      loading: input.loading,
      sideLabel: input.sideLabel,
      modeVerb: input.orderType === "limit" ? `Limit ${input.sideLabel}` : input.sideLabel,
      symbol: input.symbol,
      leverage: input.leverage,
      activeVenueName: input.activeVenueName,
      canOpenVenue: input.canOpenVenue,
      bestExecVenueName: input.bestExecVenueName,
      orderType: input.orderType,
      hasTpsl: input.hasTpsl,
      fundShortfallUsd,
    }),
  };
}
