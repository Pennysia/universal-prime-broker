"use client";

/**
 * Live browser-tab price ticker for `/t/[symbol]` modeled after Backpack Exchange:
 * `▲ 57.90 | SOL (Solana) | Pennysia` (or `SOL-PERP` when trading with >1x leverage).
 *
 * - Guards against Next.js streaming metadata overwriting `document.title` after hydration.
 * - Subscribes to live `/api/v1/perps/book/stream` mid-price ticks on perp-enabled tokens (500ms
 *   throttle) and refreshes `/api/v1/tokens/:mint/profile` every 15s on spot-only tokens.
 * - Only mounts inside `<TokenProduct />`, so non-token routes keep their standard titles.
 */

import { useEffect, useRef, useState } from "react";
import { formatUsd } from "../../lib/market/catalog";

export type TabPriceDirection = "up" | "down" | null;

const STREAM_THROTTLE_MS = 500;
const SPOT_POLL_MS = 15_000;

export interface TokenTabTitleInput {
  readonly symbol: string;
  readonly name: string;
  readonly priceUsd: number | null;
  readonly direction: TabPriceDirection;
  readonly isPerp: boolean;
}

/** Formats the Backpack-style token tab title (`▲ 57.90 | SOL-PERP (Solana) | Pennysia`). */
export function formatTokenTabTitle({
  symbol,
  name,
  priceUsd,
  direction,
  isPerp,
}: TokenTabTitleInput): string {
  const ticker = isPerp ? `${symbol}-PERP` : symbol;
  const cleanName = name.trim();
  const market = cleanName !== "" ? `${ticker} (${cleanName})` : ticker;
  const base = `${market} | Pennysia`;
  if (priceUsd === null || !Number.isFinite(priceUsd) || priceUsd <= 0) return base;
  const priceText = formatUsd(priceUsd).replace(/^\$/, "");
  const arrow = direction === "up" ? "▲ " : direction === "down" ? "▼ " : "";
  return `${arrow}${priceText} | ${base}`;
}

export interface UseTokenTabTitleOptions {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly isPerp: boolean;
  readonly hasPerps: boolean;
  readonly perpSymbol: string;
}

function parseBookMidPrice(raw: string): number | null {
  try {
    const body = JSON.parse(raw) as { readonly midPrice?: unknown } | null;
    const mid = body?.midPrice;
    return typeof mid === "number" && Number.isFinite(mid) && mid > 0 ? mid : null;
  } catch {
    return null;
  }
}

/** Syncs `document.title` to real-time price ticks, direction arrow, and Spot/Perp mode on `/t/[symbol]`. */
export function useTokenTabTitle({
  mint,
  symbol,
  name,
  priceUsd,
  change24hPct,
  isPerp,
  hasPerps,
  perpSymbol,
}: UseTokenTabTitleOptions): void {
  const [liveTick, setLiveTick] = useState<{
    readonly mint: string;
    readonly price: number;
  } | null>(null);
  const desiredRef = useRef<string | null>(null);
  const prevRef = useRef<{ symbol: string; price: number | null; dir: TabPriceDirection }>({
    symbol,
    price: null,
    dir: null,
  });

  // Real-time mid-price stream (perp tokens) or 15s lightweight refresh (spot-only tokens).
  useEffect(() => {
    if (typeof window === "undefined") return;
    let active = true;

    if (hasPerps && perpSymbol !== "" && typeof window.EventSource === "function") {
      let lastApplied = 0;
      const url = `/api/v1/perps/book/stream?symbol=${encodeURIComponent(perpSymbol)}`;
      const es = new window.EventSource(url);
      const onBook = (ev: MessageEvent<string>) => {
        if (!active) return;
        const now = Date.now();
        if (now - lastApplied < STREAM_THROTTLE_MS) return;
        const mid = parseBookMidPrice(ev.data);
        if (mid !== null) {
          lastApplied = now;
          setLiveTick({ mint, price: mid });
        }
      };
      es.addEventListener("book", onBook as EventListener);
      return () => {
        active = false;
        es.removeEventListener("book", onBook as EventListener);
        es.close();
      };
    }

    const poll = () => {
      void fetch(`/api/v1/tokens/${encodeURIComponent(mint)}/profile`, {
        headers: { accept: "application/json" },
      })
        .then(async (res) => {
          if (!res.ok || !active) return;
          const body = (await res.json()) as { readonly priceUsd?: unknown } | null;
          const p = body?.priceUsd;
          if (typeof p === "number" && Number.isFinite(p) && p > 0) setLiveTick({ mint, price: p });
        })
        .catch(() => undefined);
    };
    const id = window.setInterval(poll, SPOT_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [mint, hasPerps, perpSymbol]);

  const effectivePrice = liveTick !== null && liveTick.mint === mint ? liveTick.price : priceUsd;

  // Compute and apply desired title whenever price, mode, or token updates.
  useEffect(() => {
    const prev = prevRef.current;
    if (prev.symbol !== symbol) {
      prev.symbol = symbol;
      prev.price = null;
      prev.dir = null;
    }

    let dir: TabPriceDirection = prev.dir;
    if (effectivePrice !== null && Number.isFinite(effectivePrice) && effectivePrice > 0) {
      if (prev.price !== null && effectivePrice !== prev.price) {
        dir = effectivePrice > prev.price ? "up" : "down";
      } else if (dir === null && change24hPct !== null && Number.isFinite(change24hPct)) {
        dir = change24hPct >= 0 ? "up" : "down";
      }
      prev.price = effectivePrice;
      prev.dir = dir;
    }

    const nextTitle = formatTokenTabTitle({
      symbol,
      name,
      priceUsd: effectivePrice,
      direction: dir,
      isPerp,
    });
    desiredRef.current = nextTitle;
    if (document.title !== nextTitle) document.title = nextTitle;
  }, [symbol, name, effectivePrice, change24hPct, isPerp]);

  // Guard against Next.js streaming metadata overwriting document.title after initial hydration.
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const sync = () => {
      const want = desiredRef.current;
      if (want !== null && document.title !== want) document.title = want;
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      desiredRef.current = null;
    };
  }, []);
}
