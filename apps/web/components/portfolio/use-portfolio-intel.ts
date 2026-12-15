"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchWalletIntel, type WalletIntelWire } from "../wallet-profiler/wallet-intel-api";
import {
  fetchPortfolioRisk,
  type PortfolioHoldingRiskWire,
  type PortfolioRiskResponseWire,
} from "./portfolio-risk-api";

export interface PortfolioIntelState {
  readonly walletIntel: WalletIntelWire | null;
  readonly intelLoading: boolean;
  readonly risk: PortfolioRiskResponseWire | null;
  readonly riskLoading: boolean;
  readonly riskByMint: ReadonlyMap<string, PortfolioHoldingRiskWire>;
}

/** Loads memory-only wallet SPL PnL and portfolio overhang/risk radar for the connected wallet. */
export function usePortfolioIntel(
  wallet: string | null,
  refreshKey: number,
  fetchFn?: typeof fetch,
): PortfolioIntelState {
  const [walletIntel, setWalletIntel] = useState<WalletIntelWire | null>(null);
  const [intelLoading, setIntelLoading] = useState(false);
  const [risk, setRisk] = useState<PortfolioRiskResponseWire | null>(null);
  const [riskLoading, setRiskLoading] = useState(false);

  useEffect(() => {
    if (wallet === null || refreshKey < 0) {
      setWalletIntel(null);
      setRisk(null);
      setIntelLoading(false);
      setRiskLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setIntelLoading(true);
    setRiskLoading(true);

    void fetchWalletIntel(wallet, fetchFn, ctrl.signal).then((res) => {
      if (ctrl.signal.aborted) return;
      if (res.ok) setWalletIntel(res.data);
      setIntelLoading(false);
    });
    void fetchPortfolioRisk(wallet, fetchFn, ctrl.signal).then((res) => {
      if (ctrl.signal.aborted) return;
      if (res.ok) setRisk(res.data);
      setRiskLoading(false);
    });

    return () => ctrl.abort();
  }, [wallet, refreshKey, fetchFn]);

  const riskByMint = useMemo(() => {
    const map = new Map<string, PortfolioHoldingRiskWire>();
    for (const row of risk?.holdings ?? []) map.set(row.mint, row);
    return map;
  }, [risk]);

  return { walletIntel, intelLoading, risk, riskLoading, riskByMint };
}
