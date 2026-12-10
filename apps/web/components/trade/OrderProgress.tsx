import { canRebuild, checkLabel, failureLine, STEPS, stepStatus } from "../../lib/trade/order-copy";
import type { OrderEvent } from "../../lib/trade/run-order";
import { txUrl } from "../../lib/ui/links";
import { Card } from "../ui/Card";
import { ExternalLink } from "../ui/ExternalLink";
import { Countdown } from "./Countdown";
import styles from "./OrderProgress.module.css";

export interface OrderProgressProps {
  event: OrderEvent;
  /** First render's time for the countdown (tests). */
  now?: number;
  /** A fresh quote and build, after an expiry. */
  onRebuild: () => void;
  onDismiss: () => void;
}

/** The order's four steps, the server's passed checks, the sign countdown and the outcome. */
export function OrderProgress({ event, now, onRebuild, onDismiss }: OrderProgressProps) {
  const ticket = event.phase === "building" ? null : event.ticket;
  const order = "order" in event ? event.order : null;
  const signature = order?.signature ?? null;
  const link = signature === null ? null : txUrl(signature);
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
      {ticket !== null && ticket.checks.length > 0 ? (
        <ul className={styles["checks"]} aria-label="Checks">
          {ticket.checks.map((check) => (
            <li key={check.id} className={styles["check"]}>
              <span className={styles["ok"]} aria-hidden="true">
                ✓
              </span>
              <span>{checkLabel(check.id)}</span>
              <span className={styles["detail"]}>{check.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {link !== null && signature !== null ? (
        <div className={styles["row"]}>
          <span>Transaction</span>
          <ExternalLink href={link}>{`${signature.slice(0, 8)}…`}</ExternalLink>
        </div>
      ) : null}
      {event.phase === "failed" ? (
        <>
          <p className={styles["error"]}>{failureLine(event.failure)}</p>
          <div className={styles["actions"]}>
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
          <button type="button" className={styles["secondary"]} onClick={onDismiss}>
            New swap
          </button>
        </div>
      ) : null}
    </Card>
  );
}
