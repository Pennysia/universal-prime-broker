import Link from "next/link";
import { feeLabel, feeNote, keyedFees } from "../../lib/report/ladder";
import { mintUnit, type TokenLookup } from "../../lib/trade/offers";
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
import { Amount } from "../ui/Amount";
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
  /** Confirms the simulated output during pre-sign `review` to open the wallet signer. */
  onConfirm?: () => void;
  /** A fresh quote and build, after an expiry. */
  onRebuild: () => void;
  onDismiss: () => void;
}

/** Order steps, pre-sign simulated output & fee review, server checks, sign countdown, and outcome. */
export function OrderProgress({
  event,
  tokens,
  now,
  onConfirm,
  onRebuild,
  onDismiss,
}: OrderProgressProps) {
  const ticket = event.phase === "building" ? null : event.ticket;
  const order = "order" in event ? event.order : null;
  const orderId = order?.orderId ?? ticket?.orderId ?? null;
  const signature = order?.signature ?? null;
  const link = signature === null ? null : txUrl(signature);
  const settlement = order?.settlement ?? ticket?.settlement;
  const escrowLine = escrowStatusLine(settlement);
  const fillSig = settlement?.fillSignature ?? null;
  const fillLink = fillSig === null ? null : txUrl(fillSig);
  const showReviewTerms =
    ticket !== null && (event.phase === "review" || event.phase === "signing");
  const sellUnit = ticket !== null ? mintUnit(ticket.terms.sell.mint, tokens) : null;
  const buyUnit = ticket !== null ? mintUnit(ticket.terms.expectedOut.mint, tokens) : null;

  return (
    <Card
      title={event.phase === "review" ? "Review simulated swap" : "Order"}
      aside={
        (event.phase === "review" || event.phase === "signing") && ticket !== null ? (
          <span className={styles["row"]}>
            {event.phase === "review" ? "Confirm within" : "Sign within"}{" "}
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
      {showReviewTerms && ticket !== null && sellUnit !== null && buyUnit !== null ? (
        <dl className={styles["reviewBox"]} aria-label="Simulated swap terms">
          <div className={styles["reviewRow"]}>
            <dt>You pay</dt>
            <dd>
              <Amount
                raw={ticket.terms.sell.raw}
                decimals={sellUnit.decimals}
                symbol={sellUnit.symbol}
                why="Unknown token"
                exact
              />
            </dd>
          </div>
          <div className={styles["reviewRow"]}>
            <dt>{settlement?.kind === "escrow" ? "Quoted auction fill" : "Simulated output"}</dt>
            <dd className={styles["reviewHighlight"]}>
              <Amount
                raw={ticket.terms.expectedOut.raw}
                decimals={buyUnit.decimals}
                symbol={buyUnit.symbol}
                why="Unknown token"
                exact
              />
            </dd>
          </div>
          <div className={styles["reviewRow"]}>
            <dt>Minimum guaranteed</dt>
            <dd>
              <Amount
                raw={ticket.terms.minOut.raw}
                decimals={buyUnit.decimals}
                symbol={buyUnit.symbol}
                why="Unknown token"
                exact
              />
            </dd>
          </div>
          <div className={styles["reviewRow"]}>
            <dt>Pennysia fee</dt>
            <dd className={styles["reviewMuted"]}>0%</dd>
          </div>
          {keyedFees(ticket.terms.fees).map(({ key, fee }) => {
            const unit = mintUnit(fee.amount.mint, tokens);
            const note = feeNote(fee);
            return (
              <div key={key} className={styles["reviewRow"]}>
                <dt>
                  {feeLabel(fee.kind)}
                  {note !== null ? <span className={styles["reviewMuted"]}> · {note}</span> : null}
                </dt>
                <dd>
                  <Amount
                    raw={fee.amount.raw}
                    decimals={unit.decimals}
                    symbol={unit.symbol}
                    why="Unknown token"
                  />
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}
      {ticket !== null ? <ChecksList checks={ticket.checks} tokens={tokens} /> : null}
      {event.phase === "review" ? (
        <div className={styles["actions"]}>
          {onConfirm !== undefined ? (
            <button type="button" className={styles["button"]} onClick={onConfirm}>
              Confirm &amp; Sign
            </button>
          ) : null}
          <button type="button" className={styles["secondary"]} onClick={onDismiss}>
            Cancel
          </button>
        </div>
      ) : null}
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
