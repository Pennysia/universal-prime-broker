"use client";

import { shortAddress, txUrl } from "../../lib/ui/links";
import { ExternalLink } from "../ui/ExternalLink";
import styles from "./BuyBox.module.css";
import type { PerpExecState } from "./perp-exec";
import {
  canExecutePerpsAction,
  formatDecimalUsd,
  type PerpsPositionItem,
  venueDisplayName,
} from "./provider-groups";

export function PerpExecBanner({
  execState,
  onDismiss,
}: {
  readonly execState: PerpExecState;
  readonly onDismiss: () => void;
}) {
  if (execState.phase === "signing") {
    return (
      <p className={styles["perpStatus"]} role="status">
        {execState.summary}
      </p>
    );
  }
  if (execState.phase === "done") {
    const doneTxHref = execState.signature !== null ? txUrl(execState.signature) : null;
    return (
      <div className={styles["perpSuccess"]} role="status">
        <div className={styles["perpSuccessHead"]}>
          <strong>Order submitted!</strong>
          <button type="button" className={styles["perpDismiss"]} onClick={onDismiss}>
            Dismiss
          </button>
        </div>
        <span>{execState.summary}</span>
        {doneTxHref !== null && execState.signature !== null ? (
          <ExternalLink href={doneTxHref} title={execState.signature}>
            View on Solscan ({shortAddress(execState.signature)})
          </ExternalLink>
        ) : execState.venueOrderId !== null ? (
          <span className={styles["perpOrderMeta"]}>Order ID: {execState.venueOrderId}</span>
        ) : null}
      </div>
    );
  }
  if (execState.phase === "error") {
    return (
      <div className={styles["perpErrorRow"]} role="alert">
        <span>{execState.message}</span>
        <button type="button" className={styles["perpDismiss"]} onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    );
  }
  return null;
}

export function PerpPositionsList({
  symbol,
  positions,
  busy,
  connected,
  onClosePosition,
}: {
  readonly symbol: string;
  readonly positions: readonly PerpsPositionItem[];
  readonly busy: boolean;
  readonly connected: boolean;
  readonly onClosePosition: (pos: PerpsPositionItem) => void;
}) {
  if (positions.length === 0) return null;
  return (
    <div className={styles["posBox"]}>
      <span className={styles["posTitle"]}>Open {symbol} positions</span>
      <ul className={styles["posList"]}>
        {positions.map((pos) => (
          <li
            key={`${pos.venue}-${pos.symbol}-${pos.side}-${pos.isolated ? "iso" : "cross"}`}
            className={styles["posItem"]}
          >
            <span>
              {venueDisplayName(pos.venue)} · {pos.side === "long" ? "Long" : "Short"}{" "}
              {pos.sizeBase}
            </span>
            <span className={styles["posRight"]}>
              <span>{formatDecimalUsd(pos.unrealizedPnlUsd)}</span>
              <button
                type="button"
                className={styles["posCloseBtn"]}
                disabled={busy || !connected || !canExecutePerpsAction(pos.venue, "close")}
                onClick={() => onClosePosition(pos)}
              >
                Close
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
