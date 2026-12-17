"use client";

import { useState } from "react";
import { cx } from "../../../lib/ui/cx";
import { useWallet, useWalletAuth, useWalletSigner } from "../../../lib/wallet/WalletProvider";
import { type ArbExecState, runArbEmergencyUnwind, runArbPairExecution } from "./arb-ticket-exec";
import {
  type ArbPairCandidate,
  asExecutablePerpsVenue,
  estimateArbCaptureUsd,
} from "./arb-ticket-math";
import styles from "./CrossVenueArbModal.module.css";
import { OrderbookVenueLogo } from "./OrderbookChrome";
import { formatBookPriceBare, VENUE_NAME_MAP } from "./orderbook-view";

const ARB_LEVERAGES = [2, 5, 10] as const;

export interface CrossVenueArbModalProps {
  readonly symbol: string;
  readonly pair: ArbPairCandidate;
  readonly executableFallback?: ArbPairCandidate | null;
  readonly onClose: () => void;
}

/**
 * Institutional Cross-Venue Basis / Arb Ticket:
 * Previews Long Best Ask (Venue A) + Short Best Bid (Venue B) net of combined taker fees,
 * executes sequentially with non-custodial Privy signatures, and provides a 1-click
 * Emergency Unwind button if Leg 1 fills while Leg 2 fails.
 */
export function CrossVenueArbModal({
  symbol,
  pair,
  executableFallback = null,
  onClose,
}: CrossVenueArbModalProps) {
  const [useExecPair, setUseExecPair] = useState(!pair.executable && executableFallback !== null);
  const active = useExecPair && executableFallback !== null ? executableFallback : pair;
  const [collateralPerLeg, setCollateralPerLeg] = useState("100");
  const [leverage, setLeverage] = useState<number>(5);
  const [execState, setExecState] = useState<ArbExecState>({ kind: "idle" });

  const wallet = useWallet();
  const signer = useWalletSigner();
  const auth = useWalletAuth();
  const connected = wallet.status === "connected" && signer !== null;
  const estimate = estimateArbCaptureUsd({
    collateralPerLegUsd: collateralPerLeg,
    leverage,
    netBps: active.netBps,
  });
  const longVenueId = asExecutablePerpsVenue(active.longVenue);
  const shortVenueId = asExecutablePerpsVenue(active.shortVenue);
  const canExecuteBoth = longVenueId !== null && shortVenueId !== null && estimate !== null;
  const busy = execState.kind === "running";

  const longLabel = VENUE_NAME_MAP[active.longVenue] ?? active.longVenue;
  const shortLabel = VENUE_NAME_MAP[active.shortVenue] ?? active.shortVenue;

  return (
    <div className={styles["backdrop"]}>
      <button
        type="button"
        className={styles["backdropBtn"]}
        aria-label="Close basis ticket"
        onClick={onClose}
      />
      <div
        className={styles["dialog"]}
        role="dialog"
        aria-modal="true"
        aria-label={`Cross-venue basis ticket for ${symbol}`}
      >
        <div className={styles["head"]}>
          <div className={styles["titleRow"]}>
            <h2 className={styles["title"]}>{symbol}-PERP Basis Ticket</h2>
            <span className={cx(styles["edgeBadge"], active.netBps <= 0 && styles["edgeBadgeNeg"])}>
              {active.netBps > 0 ? `+${active.netBps.toFixed(1)}` : active.netBps.toFixed(1)} bps
              net
            </span>
          </div>
          <button type="button" className={styles["closeBtn"]} aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>

        {!pair.executable && executableFallback !== null ? (
          <p className={styles["notice"]}>
            Top market spread includes a quote-only venue (
            {VENUE_NAME_MAP[pair.longVenue] ?? pair.longVenue} /{" "}
            {VENUE_NAME_MAP[pair.shortVenue] ?? pair.shortVenue}).{" "}
            <button
              type="button"
              className={styles["levBtn"]}
              onClick={() => setUseExecPair((v) => !v)}
            >
              {useExecPair ? "View top market spread" : "Use executable Solana pair"}
            </button>
          </p>
        ) : null}

        <div className={styles["legsGrid"]}>
          <div className={styles["legCard"]}>
            <div className={styles["legTop"]}>
              <span className={styles["legLong"]}>Leg 1 · Long Ask</span>
              <span className={styles["legMeta"]}>{active.longFeeBps.toFixed(1)} bps fee</span>
            </div>
            <div className={styles["venueRow"]}>
              <OrderbookVenueLogo venue={active.longVenue} className={styles["venueLogo"]} />
              <span>{longLabel}</span>
            </div>
            <span className={styles["legPrice"]}>${formatBookPriceBare(active.longPrice)}</span>
          </div>

          <div className={styles["legCard"]}>
            <div className={styles["legTop"]}>
              <span className={styles["legShort"]}>Leg 2 · Short Bid</span>
              <span className={styles["legMeta"]}>{active.shortFeeBps.toFixed(1)} bps fee</span>
            </div>
            <div className={styles["venueRow"]}>
              <OrderbookVenueLogo venue={active.shortVenue} className={styles["venueLogo"]} />
              <span>{shortLabel}</span>
            </div>
            <span className={styles["legPrice"]}>${formatBookPriceBare(active.shortPrice)}</span>
          </div>
        </div>

        <div className={styles["controls"]}>
          <label className={styles["field"]}>
            <span>Margin per leg (USDC)</span>
            <input
              type="text"
              inputMode="decimal"
              className={styles["input"]}
              disabled={busy}
              value={collateralPerLeg}
              onChange={(e) => {
                const next = e.target.value.replace(/[^0-9.]/g, "").slice(0, 10);
                if (next === "" || /^\d*\.?\d*$/.test(next)) setCollateralPerLeg(next);
              }}
            />
          </label>
          <fieldset className={styles["levGroup"]}>
            {ARB_LEVERAGES.map((lev) => (
              <button
                key={lev}
                type="button"
                disabled={busy}
                className={cx(styles["levBtn"], leverage === lev && styles["levBtnOn"])}
                onClick={() => setLeverage(lev)}
              >
                {lev}x
              </button>
            ))}
          </fieldset>
        </div>

        <dl className={styles["summary"]}>
          <dt>Gross spread</dt>
          <dd>+{active.grossBps.toFixed(1)} bps</dd>
          <dt>Combined 2-leg taker fees</dt>
          <dd>-{(active.longFeeBps + active.shortFeeBps).toFixed(1)} bps</dd>
          <dt>Notional per leg</dt>
          <dd>{estimate?.notionalPerLegUsd ?? "—"}</dd>
          <dt>Est. net basis capture</dt>
          <dd>{estimate?.estNetUsd ?? "—"}</dd>
        </dl>

        <p className={styles["notice"]}>
          Non-custodial sequential signing: Leg 1 and Leg 2 execute on separate venues and are not
          atomic. If Leg 2 fails after Leg 1 submits, use the 1-click Unwind action immediately.
        </p>

        {execState.kind !== "idle" ? (
          <p
            className={cx(
              styles["status"],
              (execState.kind === "error" || execState.kind === "partial") && styles["statusErr"],
              execState.kind === "done" && styles["statusOk"],
            )}
            role="status"
          >
            {execState.message}
          </p>
        ) : null}

        <div className={styles["actions"]}>
          {execState.kind === "partial" && signer !== null ? (
            <button
              type="button"
              className={styles["unwindBtn"]}
              onClick={() =>
                void runArbEmergencyUnwind({
                  symbol,
                  venue: execState.leg1Venue,
                  label: execState.leg1Label,
                  signer,
                  onState: setExecState,
                })
              }
            >
              Emergency Unwind Leg 1 ({execState.leg1Label})
            </button>
          ) : null}

          <button
            type="button"
            className={styles["cta"]}
            disabled={busy || (connected && !canExecuteBoth)}
            onClick={() => {
              if (!connected || signer === null) {
                auth.openSignIn?.();
                return;
              }
              if (longVenueId === null || shortVenueId === null) return;
              void runArbPairExecution({
                symbol,
                longVenue: longVenueId,
                shortVenue: shortVenueId,
                longLabel,
                shortLabel,
                collateralPerLegUsd: collateralPerLeg,
                leverage,
                signer,
                onState: setExecState,
              });
            }}
          >
            {!connected
              ? "Sign in to execute basis pair"
              : busy
                ? "Executing pair…"
                : canExecuteBoth
                  ? `Execute Long ${longLabel} + Short ${shortLabel}`
                  : "Quote-only spread (no live executable pair)"}
          </button>
        </div>
      </div>
    </div>
  );
}
