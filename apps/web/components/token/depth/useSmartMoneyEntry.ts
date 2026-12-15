"use client";

/**
 * Memory-cached Smart-Money Avg Entry hook + overlay toggle list builder for `MultiRangeChart`.
 * Fetches `/api/v1/tokens/:mint/intel?deep=1&days=30` via the shared single-flight cache and
 * fails closed whenever fewer than 3 tracked traders carry positive `avgBuyPriceUsd`.
 */

import { useCallback, useEffect, useState } from "react";
import { fetchTokenIntelCached } from "../../../lib/market/token-intel";
import { resolveSmartMoneyAvgEntryUsd } from "../TokenSmartMoneyMath";
import type { OverlayToggleItem } from "./ChartOverlayToggles";
import { OVERLAYS, type OverlayId } from "./chart-overlays";
import type { ChartMode, TokenChartResponse } from "./types";

export function resolveChartSourceLabel(data: TokenChartResponse | null, mode: ChartMode): string {
  if (data?.priceSeries && data.priceSeries.length >= 2 && mode === "dots") return "CoinGecko";
  if (data?.source === "geckoterminal") return "GeckoTerminal";
  if (data?.source === "coingecko") return "CoinGecko";
  return "Unavailable";
}

export interface SmartMoneyEntryState {
  readonly avgEntryUsd: number | null;
  readonly activeEntryUsd: number | null;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly about: string;
  readonly setChecked: (next: boolean) => void;
}

export function useSmartMoneyEntry(
  mint: string,
  initialEntryUsd?: number | null,
  defaultOn = false,
): SmartMoneyEntryState {
  const validInitial =
    initialEntryUsd !== undefined &&
    initialEntryUsd !== null &&
    Number.isFinite(initialEntryUsd) &&
    initialEntryUsd > 0
      ? initialEntryUsd
      : null;

  const [avgEntryUsd, setAvgEntryUsd] = useState<number | null>(validInitial);
  const [reason, setReason] = useState<string | null>(null);
  const [checked, setCheckedState] = useState<boolean>(defaultOn && validInitial !== null);

  useEffect(() => {
    if (initialEntryUsd !== undefined) {
      setAvgEntryUsd(validInitial);
      setReason(validInitial === null ? "unavailable" : null);
      if (validInitial === null) setCheckedState(false);
      return;
    }
    let active = true;
    void fetchTokenIntelCached(mint, fetch, { deep: true, days: "30" }).then((payload) => {
      if (!active) return;
      const resolved = resolveSmartMoneyAvgEntryUsd(payload);
      setAvgEntryUsd(resolved);
      setReason(
        resolved !== null
          ? null
          : (payload?.topTradersReason ?? payload?.reason ?? "insufficient_traders"),
      );
      if (resolved === null) setCheckedState(false);
    });
    return () => {
      active = false;
    };
  }, [mint, initialEntryUsd, validInitial]);

  const setChecked = useCallback(
    (next: boolean) => {
      if (avgEntryUsd === null) {
        setCheckedState(false);
        return;
      }
      setCheckedState(next);
    },
    [avgEntryUsd],
  );

  const disabled = avgEntryUsd === null;
  const about = disabled
    ? `Smart-money avg entry unavailable${reason ? ` (${reason})` : ""} — requires >= 3 tracked traders on CoinGecko Analyst Pro.`
    : "Volume-weighted average entry price of CoinGecko Analyst Pro Top 10 traders vs current price.";

  return {
    avgEntryUsd,
    activeEntryUsd: checked && avgEntryUsd !== null ? avgEntryUsd : null,
    checked: checked && avgEntryUsd !== null,
    disabled,
    about,
    setChecked,
  };
}

export function buildChartToggles(params: {
  readonly priceOn: boolean;
  readonly hasLineOverlays: boolean;
  readonly rangeUp: boolean;
  readonly activeOverlays: readonly OverlayId[];
  readonly notes: Readonly<Partial<Record<OverlayId, string>>>;
  readonly smartMoney: SmartMoneyEntryState;
}): OverlayToggleItem[] {
  const { priceOn, hasLineOverlays, rangeUp, activeOverlays, notes, smartMoney } = params;
  return [
    {
      id: "price",
      label: "Price",
      about: "Token price in USD (CoinGecko canonical series in Dot mode, pool OHLCV in Candles).",
      checked: priceOn,
      note: null,
      swatch: hasLineOverlays ? "price" : rangeUp ? "up" : "down",
    },
    ...OVERLAYS.map((def) => ({
      id: def.id,
      label: def.label,
      about: def.about,
      checked: activeOverlays.includes(def.id),
      note: notes[def.id] ?? null,
    })),
    {
      id: "smartMoney",
      label: "Smart money",
      about: smartMoney.about,
      checked: smartMoney.checked,
      disabled: smartMoney.disabled,
      note: null,
      swatch: "smartMoney",
    },
  ];
}
