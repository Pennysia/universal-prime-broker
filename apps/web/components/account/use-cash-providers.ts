"use client";

import { useEffect, useRef, useState } from "react";
import {
  type CashMethod,
  type CashProvider,
  DEFAULT_CASH_PROVIDERS,
} from "../../lib/wallet/privy-funding";

const PROVIDERS_KEY = "pennysia.cash.providers";
const PROVIDERS_FRESH_MS = 30_000;
const VALID_METHODS: ReadonlySet<string> = new Set<CashMethod>(["card", "apple-pay", "google-pay"]);

function readCachedProviders(): { list: readonly CashProvider[]; at: number } | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PROVIDERS_KEY) ?? "null") as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    const { list, at } = parsed as { list?: unknown; at?: unknown };
    if (!Array.isArray(list) || typeof at !== "number") return null;
    const ok = list.every(
      (item) =>
        typeof item?.id === "string" &&
        typeof item?.name === "string" &&
        typeof item?.inWindow === "boolean" &&
        Array.isArray(item?.methods) &&
        item.methods.every((m: unknown) => typeof m === "string" && VALID_METHODS.has(m)),
    );
    return ok ? { list: list as CashProvider[], at } : null;
  } catch {
    return null;
  }
}

function writeCachedProviders(list: readonly CashProvider[], at: number): void {
  try {
    window.localStorage.setItem(PROVIDERS_KEY, JSON.stringify({ list, at }));
  } catch {
    // Private browsing or quota full: providers will refresh on next opening.
  }
}

/**
 * Loads regional card on-ramp providers from Privy in the background (throttled to 30s so VPN
 * or location changes update on the next opening) while showing cached/default providers instantly.
 */
export function useCashProviders(
  loader: (() => Promise<readonly CashProvider[]>) | null | undefined,
  open: boolean,
) {
  const [providers, setProviders] = useState<readonly CashProvider[]>(DEFAULT_CASH_PROVIDERS);
  const mounted = useRef(true);
  const startedAt = useRef(0);
  const readAt = useRef(0);
  const inFlight = useRef<Promise<readonly CashProvider[] | null> | null>(null);
  const latest = useRef(providers);
  latest.current = providers;

  useEffect(() => {
    mounted.current = true;
    const cached = readCachedProviders();
    if (cached !== null) {
      startedAt.current = cached.at;
      readAt.current = cached.at;
      setProviders(cached.list);
    }
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = (): Promise<readonly CashProvider[] | null> => {
    if (!loader) return Promise.resolve(null);
    const at = Date.now();
    startedAt.current = at;
    const req = loader()
      .then(
        (list) => {
          writeCachedProviders(list, at);
          readAt.current = at;
          if (mounted.current) setProviders(list);
          return list;
        },
        () => {
          startedAt.current = 0;
          return null;
        },
      )
      .finally(() => {
        if (inFlight.current === req) inFlight.current = null;
      });
    inFlight.current = req;
    return req;
  };

  const getFresh = (): Promise<readonly CashProvider[] | null> => {
    if (inFlight.current) return inFlight.current;
    if (Date.now() - readAt.current < PROVIDERS_FRESH_MS) return Promise.resolve(latest.current);
    return refresh();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh at most once per 30s on open.
  useEffect(() => {
    if (!loader || Date.now() - startedAt.current < PROVIDERS_FRESH_MS) return;
    void refresh();
  }, [loader, open]);

  return { providers, refresh, getFresh };
}
