"use client";

import { errorCodeOf } from "@upb/core/contract/errors";
import type { Wallet } from "@upb/core/model/amount";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useApi } from "../../lib/api/ApiProvider";
import { reportPath } from "../../lib/report/ids";
import { errorCopy } from "../../lib/ui/errors";
import { useWallet } from "../../lib/wallet/WalletProvider";
import { WalletForm } from "./WalletForm";

/** The wallet form that starts a report and opens its page. */
export function ReportStart({ initial }: { initial: string }) {
  const api = useApi();
  const router = useRouter();
  const walletState = useWallet();
  const connectedWallet = walletState.status === "connected" ? walletState.address : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  const start = async (wallet: Wallet) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError(null);
    try {
      const { reportId } = await api.createReport({ wallet }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      router.push(reportPath(reportId));
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(errorCopy(errorCodeOf(failure) ?? "internal", "read").line);
      setBusy(false);
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  };

  return (
    <WalletForm
      initial={initial}
      connectedWallet={connectedWallet}
      busy={busy}
      error={error}
      onSubmit={start}
    />
  );
}
