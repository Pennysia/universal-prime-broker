"use client";

import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { useEffect, useState } from "react";

/** The time, ticking every second only while `active` (a countdown is on screen). */
export function useNow(active: boolean): UnixMs {
  const [now, setNow] = useState(() => unixMs(Date.now()));
  useEffect(() => {
    if (!active) return;
    setNow(unixMs(Date.now()));
    const id = window.setInterval(() => setNow(unixMs(Date.now())), 1_000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}
