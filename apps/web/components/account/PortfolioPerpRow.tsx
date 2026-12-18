"use client";

import { DASH } from "@upb/core/format";
import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import { txUrl } from "../../lib/ui/links";
import { buildPerpPnlCardSpec, downloadShareCardPng } from "../../lib/ui/share-card";
import { canExecutePerpsAction } from "../token/provider-groups";
import { Badge } from "../ui/Badge";
import styles from "./Account.module.css";
import { LiqHealthCell, PerpRowRiskControls } from "./PortfolioPerpRiskControls";
import {
  formatSignedUsdDecimal,
  formatUsdDecimal,
  PERPS_ACCOUNT_VENUE_LABELS,
  type PerpsAccountPositionWire,
  parseSignedUsdE18,
  perpManageHref,
} from "./perps-account-api";
import type { PerpsClosePhase } from "./perps-close";
import { computeLiqAlertPlan, type PerpLiqAlertPlan } from "./perps-liq-alert";

export type RowCloseState =
  | { readonly kind: "busy"; readonly phase: PerpsClosePhase }
  | {
      readonly kind: "done";
      readonly signature: string | null;
      readonly venueOrderId: string | null;
    }
  | { readonly kind: "error"; readonly message: string };

export type RowAlertState =
  | { readonly kind: "busy" }
  | { readonly kind: "done"; readonly plan: PerpLiqAlertPlan }
  | { readonly kind: "error"; readonly message: string };

function pnlToneClass(text: string | null): string | undefined {
  const val = parseSignedUsdE18(text);
  if (val === null || val === 0n) return undefined;
  return val > 0n ? styles["metricPositive"] : styles["metricNegative"];
}

function formatBaseSize(sizeBase: string): string {
  const trimmed = sizeBase.trim();
  return trimmed === "" ? DASH : trimmed;
}

function phaseLabel(phase: PerpsClosePhase): string {
  if (phase === "building") return "Preparing…";
  if (phase === "signing") return "Sign…";
  return "Closing…";
}

export interface PortfolioPerpRowProps {
  readonly position: PerpsAccountPositionWire;
  readonly canClose: boolean;
  readonly closeState: RowCloseState | undefined;
  readonly onClose: (pos: PerpsAccountPositionWire, ratioBps?: number) => void;
  readonly onSaveTpsl?: (pos: PerpsAccountPositionWire, tpUsd: string, slUsd: string) => void;
  readonly alertState?: RowAlertState | undefined;
  readonly onAlertLiq?: ((pos: PerpsAccountPositionWire) => void) | undefined;
}

/** Single perpetual position row with SVG Liq Health, Partial Close, Edit TP/SL, and Liq Alert. */
export function PortfolioPerpRow({
  position,
  canClose,
  closeState,
  onClose,
  onSaveTpsl,
  alertState,
  onAlertLiq,
}: PortfolioPerpRowProps) {
  const venueName = PERPS_ACCOUNT_VENUE_LABELS[position.venue];
  const href = perpManageHref(position.symbol, 5);
  const busy = closeState?.kind === "busy";
  const venueSupportsClose = canExecutePerpsAction(position.venue, "close");
  const canSubmitClose = canClose && venueSupportsClose;
  const alertPlan = computeLiqAlertPlan(position);
  const alertBusy = alertState?.kind === "busy";
  const alertDone = alertState?.kind === "done";
  const doneLink =
    closeState?.kind === "done" && closeState.signature !== null
      ? txUrl(closeState.signature)
      : null;

  return (
    <tr>
      <td>
        <div className={styles["pairCell"]}>
          <span className={styles["pairTitle"]}>{position.symbol}-PERP</span>
          <span className={styles["pairSub"]}>
            {venueName} · {position.isolated ? "Isolated" : "Cross"}
          </span>
        </div>
      </td>
      <td>
        <Badge tone={position.side === "long" ? "positive" : "negative"}>
          {position.side === "long" ? "Long" : "Short"}
        </Badge>
      </td>
      <td className={styles["numeric"]}>{formatBaseSize(position.sizeBase)}</td>
      <td className={styles["numeric"]}>{formatUsdDecimal(position.entryPriceUsd)}</td>
      <td className={styles["numeric"]}>{formatUsdDecimal(position.markPriceUsd)}</td>
      <td className={styles["numeric"]}>{formatUsdDecimal(position.collateralUsd)}</td>
      <td className={cx(styles["numeric"], pnlToneClass(position.unrealizedPnlUsd))}>
        {formatSignedUsdDecimal(position.unrealizedPnlUsd)}
      </td>
      <td className={cx(styles["numeric"], pnlToneClass(position.fundingUsd))}>
        {formatSignedUsdDecimal(position.fundingUsd)}
      </td>
      <td className={styles["numeric"]}>
        <LiqHealthCell position={position} />
      </td>
      <td className={styles["numeric"]}>
        <div className={styles["actionStack"]}>
          <div className={styles["actionCell"]}>
            {alertPlan !== null && onAlertLiq !== undefined ? (
              <button
                type="button"
                className={cx(styles["liqAlertBtn"], alertDone && styles["liqAlertBtnDone"])}
                disabled={alertBusy || alertDone}
                title={`Push alert when ${alertPlan.symbol} moves ${alertPlan.direction} ${alertPlan.formattedTargetUsd} (10% before liquidation)`}
                onClick={() => onAlertLiq(position)}
              >
                {alertBusy ? "Setting…" : alertDone ? "Alert set ✓" : "Alert 10% before liq"}
              </button>
            ) : null}
            <button
              type="button"
              className={styles["liqAlertBtn"]}
              title={`Download & copy shareable ${position.symbol}-PERP PnL card`}
              onClick={() => {
                void downloadShareCardPng(
                  buildPerpPnlCardSpec(position),
                  `pennysia-${position.symbol.toLowerCase()}-pnl.png`,
                );
              }}
            >
              Share PnL
            </button>
            <button
              type="button"
              className={styles["closePosBtn"]}
              disabled={!canSubmitClose || busy}
              title={
                !venueSupportsClose
                  ? `Direct close on ${venueName} is not supported here — use Manage / Trade`
                  : canClose
                    ? `Close ${position.symbol}-PERP via ${venueName}`
                    : "Reconnect wallet to sign a close order"
              }
              onClick={() => onClose(position, 10_000)}
            >
              {busy ? phaseLabel(closeState.phase) : "Close"}
            </button>
            <Link href={href} className={styles["orderLink"]}>
              Manage / Trade →
            </Link>
          </div>
          {venueSupportsClose ? (
            <PerpRowRiskControls
              position={position}
              canSign={canSubmitClose}
              busy={busy}
              onPartialClose={(target, ratioBps) => onClose(target, ratioBps)}
              {...(onSaveTpsl !== undefined ? { onSaveTpsl } : {})}
            />
          ) : null}
          {alertState?.kind === "done" ? (
            <span className={styles["closeOk"]} role="status">
              Alert set: {alertState.plan.symbol} {alertState.plan.direction}{" "}
              {alertState.plan.formattedTargetUsd}
            </span>
          ) : alertState?.kind === "error" ? (
            <span className={styles["closeErr"]} role="alert">
              {alertState.message}
            </span>
          ) : null}
          {closeState?.kind === "done" ? (
            <span className={styles["closeOk"]}>
              Close submitted
              {doneLink !== null ? (
                <>
                  {" · "}
                  <a href={doneLink} target="_blank" rel="noopener noreferrer">
                    Solscan ↗
                  </a>
                </>
              ) : closeState.venueOrderId !== null ? (
                ` · #${closeState.venueOrderId}`
              ) : null}
            </span>
          ) : closeState?.kind === "error" ? (
            <span className={styles["closeErr"]} role="alert">
              {closeState.message}
            </span>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
