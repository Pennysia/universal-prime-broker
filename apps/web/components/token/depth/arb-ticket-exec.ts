"use client";

/**
 * Sequential non-custodial Privy execution controller for Cross-Venue Basis / Arb pairs:
 * 1. Open Long on Venue A
 * 2. Open Short on Venue B (only if Leg 1 succeeded)
 * 3. Instant 1-click Unwind of Leg 1 if Leg 2 fails/is rejected.
 */
import type { WalletSigner } from "../../../lib/wallet/signing";
import { executePerpAction } from "../perp-exec";
import type { PerpsVenueId } from "../provider-groups";

export type ArbExecState =
  | { readonly kind: "idle" }
  | { readonly kind: "running"; readonly message: string }
  | { readonly kind: "done"; readonly message: string }
  | {
      readonly kind: "partial";
      readonly message: string;
      readonly leg1Venue: PerpsVenueId;
      readonly leg1Label: string;
    }
  | { readonly kind: "error"; readonly message: string };

export async function runArbPairExecution(params: {
  readonly symbol: string;
  readonly longVenue: PerpsVenueId;
  readonly shortVenue: PerpsVenueId;
  readonly longLabel: string;
  readonly shortLabel: string;
  readonly collateralPerLegUsd: string;
  readonly leverage: number;
  readonly signer: WalletSigner;
  readonly onState: (state: ArbExecState) => void;
}): Promise<void> {
  const {
    symbol,
    longVenue,
    shortVenue,
    longLabel,
    shortLabel,
    collateralPerLegUsd,
    leverage,
    signer,
    onState,
  } = params;

  onState({ kind: "running", message: `Leg 1/2: Opening Long ${symbol} on ${longLabel}…` });
  let leg1Err: string | null = null;
  const leg1 = await executePerpAction(
    {
      venue: longVenue,
      action: "open",
      symbol,
      side: "long",
      collateralUsd: collateralPerLegUsd.trim(),
      leverage,
      wallet: signer.address,
    },
    signer,
    (s) => {
      if (s.phase === "error") leg1Err = s.message;
    },
  );
  if (leg1 === null) {
    onState({
      kind: "error",
      message: `Leg 1 (${longLabel}) failed: ${leg1Err ?? "cancelled"}. Leg 2 was not signed.`,
    });
    return;
  }

  onState({ kind: "running", message: `Leg 2/2: Opening Short ${symbol} on ${shortLabel}…` });
  let leg2Err: string | null = null;
  const leg2 = await executePerpAction(
    {
      venue: shortVenue,
      action: "open",
      symbol,
      side: "short",
      collateralUsd: collateralPerLegUsd.trim(),
      leverage,
      wallet: signer.address,
    },
    signer,
    (s) => {
      if (s.phase === "error") leg2Err = s.message;
    },
  );
  if (leg2 === null) {
    onState({
      kind: "partial",
      message: `Leg 1 (${longLabel}) submitted, but Leg 2 (${shortLabel}) failed: ${leg2Err ?? "cancelled"}.`,
      leg1Venue: longVenue,
      leg1Label: longLabel,
    });
    return;
  }
  onState({
    kind: "done",
    message: `Both legs submitted: Long ${symbol} on ${longLabel} + Short ${symbol} on ${shortLabel}.`,
  });
}

export async function runArbEmergencyUnwind(params: {
  readonly symbol: string;
  readonly venue: PerpsVenueId;
  readonly label: string;
  readonly signer: WalletSigner;
  readonly onState: (state: ArbExecState) => void;
}): Promise<void> {
  params.onState({
    kind: "running",
    message: `Unwinding Leg 1 Long ${params.symbol} on ${params.label}…`,
  });
  let errMsg: string | null = null;
  const res = await executePerpAction(
    {
      venue: params.venue,
      action: "close",
      symbol: params.symbol,
      side: "long",
      wallet: params.signer.address,
    },
    params.signer,
    (s) => {
      if (s.phase === "error") errMsg = s.message;
    },
  );
  if (res === null) {
    params.onState({ kind: "error", message: `Unwind failed: ${errMsg ?? "check positions"}` });
  } else {
    params.onState({ kind: "done", message: `Leg 1 (${params.label}) unwind submitted.` });
  }
}
