import type { OrderState, OrderView } from "@upb/core/model/order";
import { mintUnit, type TokenLookup } from "../../lib/trade/offers";
import { escrowStatusLine, failureLine } from "../../lib/trade/order-copy";
import { txUrl } from "../../lib/ui/links";
import { sourceName } from "../../lib/ui/source-note";
import { Amount } from "../ui/Amount";
import { Badge, type BadgeTone } from "../ui/Badge";
import { Card } from "../ui/Card";
import { ExternalLink } from "../ui/ExternalLink";
import { ChecksList } from "./ChecksList";
import styles from "./OrderSummary.module.css";

export function stateBadge(
  state: OrderState,
  settlement?: OrderView["settlement"],
): { label: string; tone: BadgeTone } {
  if (state === "submitted" && settlement?.kind === "escrow") {
    if (settlement.phase === "awaiting_fill") return { label: "Awaiting fill", tone: "accent" };
    if (settlement.phase === "expired_in_escrow") return { label: "In escrow", tone: "warn" };
  }
  switch (state) {
    case "built":
      return { label: "Not sent", tone: "neutral" };
    case "submitting":
    case "submitted":
      return { label: "Confirming", tone: "accent" };
    case "landed":
      return { label: "Landed", tone: "positive" };
    case "failed":
      return { label: "Failed", tone: "negative" };
    case "expired":
      return { label: "Expired", tone: "warn" };
  }
}

export interface OrderSummaryProps {
  order: OrderView;
  tokens: TokenLookup;
}

/** A read-only order: its state, the signed terms, the server's checks and the transaction. */
export function OrderSummary({ order, tokens }: OrderSummaryProps) {
  const badge = stateBadge(order.state, order.settlement);
  const sell = mintUnit(order.terms.sell.mint, tokens);
  const buy = mintUnit(order.terms.minOut.mint, tokens);
  const link = order.signature === null ? null : txUrl(order.signature);
  const fillSig = order.settlement?.fillSignature ?? null;
  const fillLink = fillSig === null ? null : txUrl(fillSig);
  const escrowLine = escrowStatusLine(order.settlement);
  return (
    <Card title={sourceName(order.provider)} aside={<Badge tone={badge.tone}>{badge.label}</Badge>}>
      <dl className={styles["terms"]}>
        <dt>Sell</dt>
        <dd>
          <Amount
            raw={order.terms.sell.raw}
            decimals={sell.decimals}
            symbol={sell.symbol}
            why="Unknown token"
            exact
          />
        </dd>
        <dt>Expected</dt>
        <dd>
          <Amount
            raw={order.terms.expectedOut.raw}
            decimals={buy.decimals}
            symbol={buy.symbol}
            why="Unknown token"
            exact
          />
        </dd>
        <dt title="Enforced on chain by a Lighthouse guard">Minimum</dt>
        <dd>
          <Amount
            raw={order.terms.minOut.raw}
            decimals={buy.decimals}
            symbol={buy.symbol}
            why="Unknown token"
            exact
          />
        </dd>
        {link !== null && order.signature !== null ? (
          <>
            <dt>{order.settlement?.kind === "escrow" ? "Escrow tx" : "Transaction"}</dt>
            <dd>
              <ExternalLink href={link}>{`${order.signature.slice(0, 8)}…`}</ExternalLink>
            </dd>
          </>
        ) : null}
        {fillLink !== null && fillSig !== null ? (
          <>
            <dt>{order.settlement?.phase === "cancelled" ? "Close tx" : "Fill tx"}</dt>
            <dd>
              <ExternalLink href={fillLink}>{`${fillSig.slice(0, 8)}…`}</ExternalLink>
            </dd>
          </>
        ) : null}
      </dl>
      {escrowLine !== null && order.state === "submitted" ? <p>{escrowLine}</p> : null}
      <ChecksList checks={order.checks} tokens={tokens} />
      {order.state === "failed" && order.failure !== null ? (
        <p className={styles["error"]}>
          {failureLine({ step: "confirm", kind: "order", reason: order.failure })}
        </p>
      ) : null}
      {order.state === "expired" ? (
        <p className={styles["error"]}>
          {failureLine({ step: "confirm", kind: "order", reason: "expired" })}
        </p>
      ) : null}
    </Card>
  );
}
