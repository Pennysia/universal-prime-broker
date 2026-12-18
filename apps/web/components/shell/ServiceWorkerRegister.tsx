"use client";

import { useEffect } from "react";

/** Registers `/sw.js` once in supporting browsers so Web Push & PWA notifications work. */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  }, []);
  return null;
}
