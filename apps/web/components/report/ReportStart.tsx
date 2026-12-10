"use client";

import { errorCodeOf } from "@upb/core/contract/errors";
import type { Wallet } from "@upb/core/model/amount";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApi } from "../../lib/api/ApiProvider";
import { reportPath } from "../../lib/report/ids";
import { errorCopy } from "../../lib/ui/errors";
import { WalletForm } from "./WalletForm";

/** The wallet form that starts a report and opens its page. */
export function ReportStart({ initial }: { initial: string }) {
  const api = useApi();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async (wallet: Wallet) => {
    setBusy(true);
    setError(null);
    try {
      const { reportId } = await api.createReport({ wallet });
      router.push(reportPath(reportId));
    } catch (failure) {
      setError(errorCopy(errorCodeOf(failure) ?? "internal", "read").line);
      setBusy(false);
    }
  };

  return <WalletForm initial={initial} busy={busy} error={error} onSubmit={start} />;
}
