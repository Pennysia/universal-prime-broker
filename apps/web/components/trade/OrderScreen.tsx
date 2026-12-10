"use client";

import { errorCodeOf } from "@upb/core/contract/errors";
import type { OrderView } from "@upb/core/model/order";
import { useEffect, useMemo, useState } from "react";
import { useApi } from "../../lib/api/ApiProvider";
import { useResource } from "../../lib/api/useResource";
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
  const tokens = useResource("tokens", (client, signal) => client.tokens({ signal }));
  const lookup = useMemo(() => tokenLookup(tokens.data?.tokens ?? []), [tokens.data]);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | null = null;
    let reads = 0;
    const read = () => {
      reads += 1;
      api.order(orderId, { signal: controller.signal }).then(
        (view) => {
          if (controller.signal.aborted) return;
          setOrder(view);
          setError(null);
          const wait = nextOrderRead(view);
          if (wait !== null && reads < RECEIPT_POLL.maxReads) timer = window.setTimeout(read, wait);
        },
        (failure: unknown) => {
          if (controller.signal.aborted) return;
          const copy = errorCopy(errorCodeOf(failure) ?? "internal", "read");
          setError(copy.line);
          if (copy.retryable && reads < RECEIPT_POLL.maxReads) {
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
  }, [api, orderId]);

  return (
    <div className={styles["column"]}>
      {error !== null ? <p className={styles["error"]}>{error}</p> : null}
      {order !== null ? <OrderSummary order={order} tokens={lookup} /> : null}
      {order !== null && order.receipt !== null ? <Receipt row={order.receipt.row} /> : null}
    </div>
  );
}
