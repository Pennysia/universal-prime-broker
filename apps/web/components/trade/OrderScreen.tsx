"use client";

import { type AnyErrorCode, errorCodeOf } from "@upb/core/contract/errors";
import type { OrderView } from "@upb/core/model/order";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import errorStyles from "../../app/error.module.css";
import { useApi } from "../../lib/api/ApiProvider";
import { useResource } from "../../lib/api/useResource";
import { clearActiveOrderIdIf } from "../../lib/trade/active-order";
import { tokenLookup } from "../../lib/trade/offers";
import { nextOrderRead } from "../../lib/trade/order-page";
import { RECEIPT_POLL } from "../../lib/trade/order-runner";
import { errorCopy } from "../../lib/ui/errors";
import { OrderSummary } from "./OrderSummary";
import { Receipt } from "./Receipt";
import styles from "./TradeScreen.module.css";

/** One order, read-only, read again while it is in flight or its receipt is still pending. */
export function OrderScreen({ orderId }: { orderId: string }) {
  const api = useApi();
  const [attempt, setAttempt] = useState(0);
  const [tokensAttempt, setTokensAttempt] = useState(0);
  const tokens = useResource(
    tokensAttempt === 0 ? "tokens" : `tokens:${tokensAttempt}`,
    (client, signal) => client.tokens({ signal }),
  );
  const lookup = useMemo(() => tokenLookup(tokens.data?.tokens ?? []), [tokens.data]);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [errorCode, setErrorCode] = useState<AnyErrorCode | null>(null);

  useEffect(() => {
    if (attempt < 0) return;
    const controller = new AbortController();
    let timer: number | null = null;
    let reads = 0;
    const read = () => {
      reads += 1;
      api.order(orderId, { signal: controller.signal }).then(
        (view) => {
          if (controller.signal.aborted) return;
          setOrder(view);
          setErrorCode(null);
          if (view.state === "landed" || view.state === "failed" || view.state === "expired") {
            clearActiveOrderIdIf(orderId);
          }
          const wait = nextOrderRead(view);
          if (wait !== null && reads < RECEIPT_POLL.maxReads) timer = window.setTimeout(read, wait);
        },
        (failure: unknown) => {
          if (controller.signal.aborted) return;
          const code = errorCodeOf(failure) ?? "internal";
          setErrorCode(code);
          if (code === "not_found") clearActiveOrderIdIf(orderId);
          if (errorCopy(code, "read").retryable && reads < RECEIPT_POLL.maxReads) {
            timer = window.setTimeout(read, RECEIPT_POLL.pendingMs);
          }
        },
      );
    };
    read();
    return () => {
      controller.abort();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [api, orderId, attempt]);

  const retry = () => {
    setErrorCode(null);
    setAttempt((n) => n + 1);
    if (tokens.error !== null) setTokensAttempt((n) => n + 1);
  };

  const visibleOrder = order !== null && order.orderId === orderId ? order : null;

  return (
    <div className={styles["column"]}>
      {errorCode === "not_found" ? (
        <div className={errorStyles["notice"]} role="alert">
          <p className={styles["error"]}>Order not found.</p>
          <p className={errorStyles["message"]}>
            Orders expire after 24 hours or when the server restarts. If this swap landed on chain,
            you can review your balances in your portfolio.
          </p>
          <div className={errorStyles["actions"]}>
            <Link href="/portfolio" className={errorStyles["primary"]}>
              Go to Portfolio
            </Link>
            <button type="button" className={errorStyles["secondary"]} onClick={retry}>
              Retry
            </button>
          </div>
        </div>
      ) : errorCode !== null ? (
        <div className={errorStyles["retryRow"]} role="alert">
          <p className={styles["error"]}>{errorCopy(errorCode, "read").line}</p>
          <button type="button" className={errorStyles["secondary"]} onClick={retry}>
            Retry
          </button>
        </div>
      ) : null}
      {visibleOrder !== null ? <OrderSummary order={visibleOrder} tokens={lookup} /> : null}
      {visibleOrder !== null && visibleOrder.receipt !== null ? (
        <Receipt row={visibleOrder.receipt.row} provider={visibleOrder.provider} />
      ) : null}
    </div>
  );
}
