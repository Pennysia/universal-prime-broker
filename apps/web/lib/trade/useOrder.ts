"use client";

import { unixMs } from "@upb/core/model/amount";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useApi } from "../api/ApiProvider";
import { isOrderId } from "./order-page";
import { createOrderRunner, type OrderRunner } from "./order-runner";
import type { OrderEvent } from "./run-order";

const ACTIVE_ORDER_KEY = "upb.activeOrderId";

function readActiveOrderId(): string | null {
  try {
    const stored = window.sessionStorage.getItem(ACTIVE_ORDER_KEY);
    return stored !== null && isOrderId(stored) ? stored : null;
  } catch {
    return null;
  }
}

function writeActiveOrderId(orderId: string | null): void {
  try {
    if (orderId === null) window.sessionStorage.removeItem(ACTIVE_ORDER_KEY);
    else window.sessionStorage.setItem(ACTIVE_ORDER_KEY, orderId);
  } catch {
    // Storage refused (private mode or sandbox): continue without persistence.
  }
}

const deps = {
  clock: { now: () => unixMs(Date.now()) },
  timers: {
    setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
    clearTimeout: (handle: object | number) => window.clearTimeout(handle as number),
  },
};

export interface UseOrderResult {
  runner: OrderRunner;
  event: OrderEvent | null;
  /** An orderId persisted from a prior reload while submitting or confirming, if any. */
  recoveredOrderId: string | null;
  dismissRecovered: () => void;
}

/** The page's order runner and its latest event; persists in-flight orderId across reloads. */
export function useOrder(): UseOrderResult {
  const api = useApi();
  const [runner] = useState(() => createOrderRunner({ api, ...deps }));
  const event = useSyncExternalStore(runner.subscribe, runner.get, runner.get);
  const [recoveredOrderId, setRecoveredOrderId] = useState<string | null>(null);
  const hadEvent = useRef(false);

  useEffect(() => {
    const stored = readActiveOrderId();
    if (stored !== null) setRecoveredOrderId(stored);
    return () => runner.dismiss();
  }, [runner]);

  useEffect(() => {
    if (event === null) {
      if (hadEvent.current) writeActiveOrderId(null);
      return;
    }
    hadEvent.current = true;
    setRecoveredOrderId(null);
    if (event.phase === "submitting" || event.phase === "confirming") {
      writeActiveOrderId(event.ticket.orderId);
      return;
    }
    if (event.phase === "done" || event.phase === "failed") {
      writeActiveOrderId(null);
    }
  }, [event]);

  const inFlight = event?.phase === "submitting" || event?.phase === "confirming";
  useEffect(() => {
    if (!inFlight) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [inFlight]);

  const dismissRecovered = useCallback(() => {
    writeActiveOrderId(null);
    setRecoveredOrderId(null);
  }, []);

  return { runner, event, recoveredOrderId, dismissRecovered };
}
