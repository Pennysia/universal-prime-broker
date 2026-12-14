import Link from "next/link";
import type { TokenLookup } from "../../lib/trade/offers";
import {
  canRebuild,
  escrowStatusLine,
  failureLine,
  STEPS,
  stepStatus,
} from "../../lib/trade/order-copy";
import { orderPath } from "../../lib/trade/order-page";
import type { OrderEvent } from "../../lib/trade/run-order";
import { txUrl } from "../../lib/ui/links";
import { Card } from "../ui/Card";
import { ExternalLink } from "../ui/ExternalLink";
import { ChecksList } from "./ChecksList";
import { Countdown } from "./Countdown";
import styles from "./OrderProgress.module.css";

export interface OrderProgressProps {
  event: OrderEvent;
  /** Decimals and symbols for the checks' amounts. */
  tokens: TokenLookup;
  /** First render's time for the countdown (tests). */
  now?: number;
  /** A fresh quote and build, after an expiry. */
  onRebuild: () => void;
  onDismiss: () => void;
}

/** The order's four steps, the server's passed checks, the sign countdown and the outcome. */
export function OrderProgress({ event, tokens, now, onRebuild, onDismiss }: OrderProgressProps) {
  const ticket = event.phase === "building" ? null : event.ticket;
  const order = "order" in event ? event.order : null;
  const orderId = order?.orderId ?? ticket?.orderId ?? null;
  const signature = order?.signature ?? null;
  const link = signature === null ? null : txUrl(signature);
  const settlement = order?.settlement ?? ticket?.settlement;
  const escrowLine = escrowStatusLine(settlement);
  const fillSig = settlement?.fillSignature ?? null;
  const fillLink = fillSig === null ? null : txUrl(fillSig);
  return (
    <Card
      title="Order"
      aside={
        event.phase === "signing" && ticket !== null ? (
          <span className={styles["row"]}>
            Sign within{" "}
            <Countdown until={ticket.expiresAt} {...(now === undefined ? {} : { now })} />
          </span>
        ) : undefined
      }
    >
      <ol className={styles["steps"]}>
        {STEPS.map((step) => (
          <li key={step.id} className={`${styles["step"]} ${styles[stepStatus(event, step.id)]}`}>
            {step.label}
          </li>
        ))}
      </ol>
      {ticket !== null ? <ChecksList checks={ticket.checks} tokens={tokens} /> : null}
      {escrowLine !== null ? <p className={styles["row"]}>{escrowLine}</p> : null}
      {link !== null && signature !== null ? (
        <div className={styles["row"]}>
          <span>{settlement?.kind === "escrow" ? "Escrow tx" : "Transaction"}</span>
          <ExternalLink href={link}>{`${signature.slice(0, 8)}…`}</ExternalLink>
        </div>
      ) : null}
      {fillLink !== null && fillSig !== null ? (
        <div className={styles["row"]}>
          <span>{settlement?.phase === "cancelled" ? "Close tx" : "Fill tx"}</span>
          <ExternalLink href={fillLink}>{`${fillSig.slice(0, 8)}…`}</ExternalLink>
        </div>
      ) : null}
      {event.phase === "confirming" && orderId !== null ? (
        <div className={styles["actions"]}>
          <Link className={styles["secondary"]} href={orderPath(orderId)}>
            View order
          </Link>
        </div>
      ) : null}
      {event.phase === "failed" ? (
        <>
          <p className={styles["error"]}>{failureLine(event.failure)}</p>
          <div className={styles["actions"]}>
            {event.sent === "unknown" && orderId !== null ? (
              <Link className={styles["secondary"]} href={orderPath(orderId)}>
                Check order status
              </Link>
            ) : null}
            {canRebuild(event.failure) ? (
              <button type="button" className={styles["button"]} onClick={onRebuild}>
                Rebuild
              </button>
            ) : null}
            <button type="button" className={styles["secondary"]} onClick={onDismiss}>
              Close
            </button>
          </div>
        </>
      ) : null}
      {event.phase === "done" ? (
        <div className={styles["actions"]}>
          <Link className={styles["secondary"]} href={orderPath(event.order.orderId)}>
            Share receipt
          </Link>
          <button type="button" className={styles["secondary"]} onClick={onDismiss}>
            New swap
          </button>
        </div>
      ) : null}
    </Card>
  );
}
