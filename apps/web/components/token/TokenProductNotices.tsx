"use client";

import type { AnyErrorCode } from "@upb/core/contract/errors";
import Link from "next/link";
import errorStyles from "../../app/error.module.css";
import { orderPath } from "../../lib/trade/order-page";
import { errorCopy } from "../../lib/ui/errors";
import styles from "./TokenProduct.module.css";

export interface TokenProductNoticesProps {
  readonly bootError: AnyErrorCode | null;
  readonly bootErrorPrefix: string;
  readonly onRetryBoot: () => void;
  readonly hasActiveEvent: boolean;
  readonly recoveredOrderId: string | null;
  readonly onDismissRecovered: () => void;
}

/** Inline boot-retry and recovered-order banners shown above the offers table. */
export function TokenProductNotices({
  bootError,
  bootErrorPrefix,
  onRetryBoot,
  hasActiveEvent,
  recoveredOrderId,
  onDismissRecovered,
}: TokenProductNoticesProps) {
  return (
    <>
      {bootError !== null ? (
        <div className={errorStyles["retryRow"]} role="alert">
          <p className={styles["error"]}>
            {bootErrorPrefix}
            {errorCopy(bootError, "read").line}
          </p>
          <button type="button" className={errorStyles["secondary"]} onClick={onRetryBoot}>
            Retry
          </button>
        </div>
      ) : null}

      {!hasActiveEvent && recoveredOrderId !== null ? (
        <div className={errorStyles["retryRow"]} role="status">
          <p className={errorStyles["message"]}>
            An order was still in progress before this page reloaded.
          </p>
          <div className={errorStyles["actions"]}>
            <Link
              href={orderPath(recoveredOrderId)}
              className={errorStyles["primary"]}
              onClick={onDismissRecovered}
            >
              Check order
            </Link>
            <button type="button" className={errorStyles["secondary"]} onClick={onDismissRecovered}>
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
