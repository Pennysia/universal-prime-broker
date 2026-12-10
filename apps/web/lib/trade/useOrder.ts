"use client";

import { unixMs } from "@upb/core/model/amount";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useApi } from "../api/ApiProvider";
import { createOrderRunner, type OrderRunner } from "./order-runner";
import type { OrderEvent } from "./run-order";

const deps = {
  clock: { now: () => unixMs(Date.now()) },
  timers: {
    setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
    clearTimeout: (handle: object | number) => window.clearTimeout(handle as number),
  },
};

/** The page's order runner and its latest event; the order stops following on unmount. */
export function useOrder(): { runner: OrderRunner; event: OrderEvent | null } {
  const api = useApi();
  const [runner] = useState(() => createOrderRunner({ api, ...deps }));
  const event = useSyncExternalStore(runner.subscribe, runner.get, runner.get);
  useEffect(() => () => runner.dismiss(), [runner]);
  return { runner, event };
}
