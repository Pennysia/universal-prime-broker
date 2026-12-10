"use client";

import { unixMs } from "@upb/core/model/amount";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useApi } from "../api/ApiProvider";
import { createReportStore, type ReportStoreState } from "./store";

const browserClock = { now: () => unixMs(Date.now()) };
const browserTimers = {
  setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
  clearTimeout: (handle: object | number) => window.clearTimeout(handle as number),
};

/** The report `reportId`, polled while it runs. */
export function useReport(reportId: string): ReportStoreState {
  const api = useApi();
  const [store] = useState(() =>
    createReportStore(reportId, {
      load: (id, signal) => api.report(id, { signal }),
      clock: browserClock,
      timers: browserTimers,
    }),
  );
  useEffect(() => {
    store.start();
    return () => store.stop();
  }, [store]);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
