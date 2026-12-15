"use client";

/**
 * Concise "vs CEX Funding Edge" pill for `PerpTradeBox`.
 * Uses server-annotated `cexEdge` when present and fresh (`<= MAX_AGE_MS.shopGate`),
 * otherwise lazily computes against the memory-only `/api/v1/market/derivatives` snapshot.
 * Fails closed (renders nothing) when unmatched or stale.
 */

import { useEffect, useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import {
  computeClientCexEdge,
  indexCexBenchmarks,
  isFreshCexTimestamp,
} from "../markets/perps-cex-edge";
import {
  fetchDerivativesCached,
  formatBasisSpreadBps,
  formatFundingEdgeLabel,
  formatSignedBps24h,
} from "../markets/perps-cex-format";
import type { DerivativesMacroWire, PerpsCexEdge } from "../markets/types";
import styles from "./PerpTradeBox.module.css";

export interface PerpTradeBoxCexPillProps {
  readonly symbol: string;
  readonly entryPriceUsd: string;
  readonly fundingHourlyBps: number | null;
  readonly serverEdge?: PerpsCexEdge | null | undefined;
  readonly nowMs?: number | undefined;
}

function pillToneClass(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps) || Math.abs(bps) < 0.05) {
    return styles["cexEdgeNeutral"] ?? "";
  }
  return bps > 0 ? (styles["cexEdgePositive"] ?? "") : (styles["cexEdgeNegative"] ?? "");
}

export function PerpTradeBoxCexPill({
  symbol,
  entryPriceUsd,
  fundingHourlyBps,
  serverEdge,
  nowMs,
}: PerpTradeBoxCexPillProps) {
  const [wire, setWire] = useState<DerivativesMacroWire | null>(null);
  const needsClientFetch = serverEdge === undefined;

  useEffect(() => {
    if (!needsClientFetch) return;
    let active = true;
    void fetchDerivativesCached().then((loaded) => {
      if (active && loaded !== null) setWire(loaded);
    });
    return () => {
      active = false;
    };
  }, [needsClientFetch]);

  const edge = useMemo<PerpsCexEdge | null>(() => {
    const refNow = nowMs ?? serverEdge?.observedAt ?? wire?.observedAt ?? Date.now();
    if (serverEdge !== undefined) {
      if (serverEdge === null || !isFreshCexTimestamp(serverEdge.observedAt, refNow)) return null;
      return serverEdge;
    }
    if (wire === null) return null;
    const cexMap = indexCexBenchmarks(wire.tickers, wire.observedAt, refNow);
    return computeClientCexEdge(
      { symbol, markPriceUsd: entryPriceUsd, fundingRateHourlyBps: fundingHourlyBps },
      cexMap,
      refNow,
    );
  }, [symbol, entryPriceUsd, fundingHourlyBps, serverEdge, wire, nowMs]);

  const label = edge !== null ? formatFundingEdgeLabel(edge) : null;
  if (edge === null || label === null) return null;

  const detail = `${edge.cexSymbol} (${edge.cexMarket}) · Onchain ${formatSignedBps24h(edge.onchainFundingRate24hBps)} vs ${edge.exchangeLabel} ${formatSignedBps24h(edge.cexFundingRate24hBps)} · Basis ${formatBasisSpreadBps(edge.basisSpreadBps)}`;

  return (
    <div className={styles["cexEdgeRow"]}>
      <span className={styles["cexEdgeLabel"]}>vs CEX Funding Edge</span>
      <span
        className={cx(styles["cexEdgePill"], pillToneClass(edge.fundingEdge24hBps))}
        title={detail}
      >
        {label}
      </span>
    </div>
  );
}
