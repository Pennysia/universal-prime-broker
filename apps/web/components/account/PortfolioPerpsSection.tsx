"use client";

import Link from "next/link";
import { useContext, useState, useSyncExternalStore } from "react";
import { cx } from "../../lib/ui/cx";
import type { WalletSigner } from "../../lib/wallet/signing";
import { WalletContext } from "../../lib/wallet/WalletProvider";
import { Badge } from "../ui/Badge";
import styles from "./Account.module.css";
import { PortfolioPerpMarginBar } from "./PortfolioPerpMarginBar";
import { PortfolioPerpRow, type RowAlertState, type RowCloseState } from "./PortfolioPerpRow";
import {
  formatUsdDecimal,
  PERPS_ACCOUNT_VENUE_LABELS,
  type PerpsAccountPositionWire,
  type PerpsAccountWire,
} from "./perps-account-api";
import { closePerpPosition, updatePerpPositionTpsl } from "./perps-close";
import { createPerpLiqAlert, type PushSubscriptionWire } from "./perps-liq-alert";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
const noSub = () => () => {};
const noSnap = () => null;

export interface PortfolioPerpsSectionProps {
  readonly connected: boolean;
  readonly account: PerpsAccountWire | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onRetry?: (() => void) | undefined;
  readonly inline?: boolean;
  readonly signerOverride?: WalletSigner | null;
  readonly fetchFn?: typeof fetch;
  readonly subscribePush?: (publicKey: string) => Promise<PushSubscriptionWire>;
}

function positionKey(pos: PerpsAccountPositionWire): string {
  return `${pos.venue}-${pos.symbol}-${pos.side}-${pos.isolated ? "iso" : "cross"}`;
}

/** Live perpetual positions & venue equity summary for `/portfolio`. */
export function PortfolioPerpsSection({
  connected,
  account,
  loading,
  error,
  onRetry,
  inline = false,
  signerOverride,
  fetchFn = defaultFetch,
  subscribePush,
}: PortfolioPerpsSectionProps) {
  const walletCtx = useContext(WalletContext);
  const walletState = useSyncExternalStore(
    walletCtx?.store.subscribe ?? noSub,
    walletCtx?.store.get ?? noSnap,
    walletCtx?.store.get ?? noSnap,
  );
  const liveSigner =
    walletCtx !== null && walletState?.status === "connected" ? walletCtx.store.signer() : null;
  const signer = signerOverride !== undefined ? signerOverride : liveSigner;

  const [closeMap, setCloseMap] = useState<Readonly<Record<string, RowCloseState>>>({});
  const [alertMap, setAlertMap] = useState<Readonly<Record<string, RowAlertState>>>({});
  const [alertToast, setAlertToast] = useState<{
    readonly kind: "ok" | "error";
    readonly message: string;
  } | null>(null);

  const handleLiqAlert = async (pos: PerpsAccountPositionWire) => {
    const key = positionKey(pos);
    setAlertMap((prev) => ({ ...prev, [key]: { kind: "busy" } }));
    const res = await createPerpLiqAlert({
      position: pos,
      fetchFn,
      ...(subscribePush !== undefined ? { subscribePush } : {}),
    });
    if (res.ok) {
      setAlertMap((prev) => ({ ...prev, [key]: { kind: "done", plan: res.plan } }));
      setAlertToast({
        kind: "ok",
        message: `Liquidation alert active for ${res.plan.symbol} ${res.plan.direction} ${res.plan.formattedTargetUsd}.`,
      });
    } else {
      setAlertMap((prev) => ({ ...prev, [key]: { kind: "error", message: res.message } }));
      setAlertToast({ kind: "error", message: res.message });
    }
  };

  const handleClosePosition = async (pos: PerpsAccountPositionWire, closeRatioBps = 10_000) => {
    if (signer === null) return;
    const key = positionKey(pos);
    setCloseMap((prev) => ({ ...prev, [key]: { kind: "busy", phase: "building" } }));
    const res = await closePerpPosition({
      position: pos,
      signer,
      closeRatioBps,
      fetchFn,
      onPhase: (phase) => setCloseMap((prev) => ({ ...prev, [key]: { kind: "busy", phase } })),
    });
    if (res.ok) {
      setCloseMap((prev) => ({
        ...prev,
        [key]: { kind: "done", signature: res.signature, venueOrderId: res.venueOrderId },
      }));
      onRetry?.();
    } else {
      setCloseMap((prev) => ({ ...prev, [key]: { kind: "error", message: res.message } }));
    }
  };

  const handleSaveTpsl = async (pos: PerpsAccountPositionWire, tpUsd: string, slUsd: string) => {
    if (signer === null) return;
    const key = positionKey(pos);
    setCloseMap((prev) => ({ ...prev, [key]: { kind: "busy", phase: "building" } }));
    const res = await updatePerpPositionTpsl({
      position: pos,
      takeProfitPriceUsd: tpUsd,
      stopLossPriceUsd: slUsd,
      signer,
      fetchFn,
      onPhase: (phase) => setCloseMap((prev) => ({ ...prev, [key]: { kind: "busy", phase } })),
    });
    if (res.ok) {
      setAlertToast({ kind: "ok", message: `Updated TP/SL for ${pos.symbol}-PERP.` });
      setCloseMap((prev) => ({
        ...prev,
        [key]: { kind: "done", signature: res.signature, venueOrderId: res.venueOrderId },
      }));
      onRetry?.();
    } else {
      setCloseMap((prev) => ({ ...prev, [key]: { kind: "error", message: res.message } }));
    }
  };

  return (
    <section
      id={inline ? undefined : "portfolio-panel-positions"}
      role={inline ? undefined : "tabpanel"}
      aria-labelledby={inline ? undefined : "portfolio-tab-positions"}
      aria-label={inline ? "Open perpetual positions" : undefined}
      className={styles["card"]}
    >
      <div className={styles["cardHead"]}>
        <div className={styles["cardTitleGroup"]}>
          <h2 className={styles["cardTitle"]}>Perp positions</h2>
          {account !== null ? <Badge tone="neutral">{account.positions.length} open</Badge> : null}
        </div>
        <Link href="/perps" className={styles["csvLink"]}>
          Open Perps terminal →
        </Link>
      </div>

      {account !== null && account.venues.length > 0 ? (
        <ul className={styles["venuePills"]} aria-label="Perp venue account status">
          {account.venues.map((venue) => {
            const label = PERPS_ACCOUNT_VENUE_LABELS[venue.venue];
            return (
              <li key={venue.venue} className={styles["venuePill"]}>
                <span className={styles["venuePillName"]}>{label}</span>
                {venue.ok ? (
                  <span className={styles["venuePillMeta"]}>
                    {venue.initialized
                      ? `${formatUsdDecimal(venue.collateralUsd)} · ${venue.positionCount} pos`
                      : venue.venue === "jupiter_perps"
                        ? "No open pos ($0)"
                        : "No account ($0)"}
                  </span>
                ) : (
                  <span className={styles["venuePillWarn"]}>Unavailable</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {connected && !inline ? (
        <PortfolioPerpMarginBar signer={signer} onComplete={onRetry} fetchFn={fetchFn} />
      ) : null}

      {alertToast !== null ? (
        <div
          className={cx(
            styles["alertToast"],
            alertToast.kind === "ok" ? styles["alertToastOk"] : styles["alertToastErr"],
          )}
          role={alertToast.kind === "ok" ? "status" : "alert"}
        >
          <span>{alertToast.message}</span>
          <button
            type="button"
            className={styles["alertToastClose"]}
            aria-label="Dismiss alert notification"
            onClick={() => setAlertToast(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {!connected ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyTitle"]}>Connect a wallet to view perp positions</p>
          <p className={styles["emptyBody"]}>
            Pennysia reads public perpetual margin accounts across Pacifica, Bulk, GMTrade, Jupiter
            Perps, and Phoenix Perps with zero custody.
          </p>
        </div>
      ) : error !== null && account === null ? (
        <div className={styles["emptyState"]} role="alert">
          <p className={styles["emptyTitle"]}>{error}</p>
          {onRetry !== undefined ? (
            <div className={styles["actions"]}>
              <button type="button" className={styles["ghostBtn"]} onClick={onRetry}>
                Retry
              </button>
            </div>
          ) : null}
        </div>
      ) : loading && account === null ? (
        <div className={styles["emptyState"]} role="status">
          <p className={styles["emptyBody"]}>Loading live perpetual positions…</p>
        </div>
      ) : account === null || account.positions.length === 0 ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyTitle"]}>No open perpetual positions</p>
          <p className={styles["emptyBody"]}>
            Open perp positions across Pacifica, Bulk, GMTrade, Jupiter Perps, and Phoenix Perps
            appear here with live entry, mark, unrealized PnL, funding, and liquidation prices.
          </p>
          <div className={styles["actions"]}>
            <Link href="/perps" className={styles["ghostBtn"]}>
              Explore Solana Perps →
            </Link>
          </div>
        </div>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col">Side</th>
                <th scope="col" className={styles["numeric"]}>
                  Size
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Entry
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Mark
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Margin
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Unrealized PnL
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Funding
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Liq. price
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {account.positions.map((pos) => {
                const key = positionKey(pos);
                return (
                  <PortfolioPerpRow
                    key={key}
                    position={pos}
                    canClose={signer !== null}
                    closeState={closeMap[key]}
                    onClose={(target, ratioBps) => void handleClosePosition(target, ratioBps)}
                    onSaveTpsl={(target, tp, sl) => void handleSaveTpsl(target, tp, sl)}
                    alertState={alertMap[key]}
                    onAlertLiq={(target) => void handleLiqAlert(target)}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
