"use client";

import type { AnyErrorCode } from "@upb/core/contract/errors";
import type { AttributionLine } from "@upb/core/contract/meta";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteBook } from "@upb/core/model/offer";
import Link from "next/link";
import errorStyles from "../../app/error.module.css";
import type { TokenLookup } from "../../lib/trade/offers";
import { orderPath } from "../../lib/trade/order-page";
import type { OrderEvent } from "../../lib/trade/run-order";
import { errorCopy } from "../../lib/ui/errors";
import { OfferTable } from "../trade/OfferTable";
import { OrderProgress } from "../trade/OrderProgress";
import { Receipt } from "../trade/Receipt";
import { ReferenceLine } from "../trade/ReferenceLine";
import styles from "./TokenProduct.module.css";

export interface TokenOffersPanelProps {
  readonly bootError: AnyErrorCode | null;
  readonly bootErrorPrefix: string;
  readonly onRetryBoot: () => void;
  readonly recoveredOrderId: string | null;
  readonly onDismissRecovered: () => void;
  readonly event: OrderEvent | null;
  readonly startedMarketOut: Raw | null;
  readonly onRebuild: () => void;
  readonly onDismissOrder: () => void;
  readonly book: QuoteBook | null;
  readonly tokens: TokenLookup;
  readonly selectedOfferId: string | null;
  readonly expandedOfferId: string | null;
  readonly locked: boolean;
  readonly loading: boolean;
  readonly quoteError: AnyErrorCode | null;
  readonly attribution: readonly AttributionLine[] | null;
  readonly onSelectOffer: (id: string) => void;
  readonly onToggleOffer: (id: string) => void;
}

/** Offers tab panel: live OfferTable, ReferenceLine, OrderProgress, Receipt, and error states. */
export function TokenOffersPanel({
  bootError,
  bootErrorPrefix,
  onRetryBoot,
  recoveredOrderId,
  onDismissRecovered,
  event,
  startedMarketOut,
  onRebuild,
  onDismissOrder,
  book,
  tokens,
  selectedOfferId,
  expandedOfferId,
  locked,
  loading,
  quoteError,
  attribution,
  onSelectOffer,
  onToggleOffer,
}: TokenOffersPanelProps) {
  return (
    <div className={styles["offersStack"]}>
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

      {event === null && recoveredOrderId !== null ? (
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

      {event !== null ? (
        <OrderProgress
          event={event}
          tokens={tokens}
          onRebuild={onRebuild}
          onDismiss={onDismissOrder}
        />
      ) : null}

      {event?.phase === "done" && event.order.receipt !== null ? (
        <Receipt row={event.order.receipt.row} bookMarketOut={startedMarketOut} />
      ) : null}

      {book !== null ? (
        <>
          <OfferTable
            book={book}
            tokens={tokens}
            selectedId={selectedOfferId}
            expandedId={expandedOfferId}
            disabled={locked}
            onSelect={onSelectOffer}
            onToggle={onToggleOffer}
          />
          <ReferenceLine book={book} tokens={tokens} attribution={attribution} />
        </>
      ) : quoteError !== null ? (
        <p className={styles["error"]} role="alert">
          {errorCopy(quoteError, "read").line}
        </p>
      ) : (
        <p className={styles["empty"]}>
          {loading
            ? "Quoting live Solana venues…"
            : "Enter an amount in the trade box to compare live offers across venues."}
        </p>
      )}
    </div>
  );
}
