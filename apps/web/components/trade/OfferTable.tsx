"use client";

import type { ProviderOutcome, ProviderStatus, QuoteBook } from "@upb/core/model/offer";
import { Fragment } from "react";
import {
  metricHeader,
  metricWhy,
  mintUnit,
  rankedOffers,
  type TokenLookup,
  vsMarketWhy,
} from "../../lib/trade/offers";
import { cx } from "../../lib/ui/cx";
import { sourceName } from "../../lib/ui/source-note";
import { Amount } from "../ui/Amount";
import { Badge } from "../ui/Badge";
import { Bps } from "../ui/Bps";
import { ProviderLogo } from "../ui/ProviderLogo";
import { Countdown } from "./Countdown";
import { OfferDetails } from "./OfferDetails";
import styles from "./OfferTable.module.css";

export function statusLabel(status: ProviderStatus): string {
  switch (status) {
    case "ok":
      return "ok";
    case "no_route":
      return "no route";
    case "rate_limited":
    case "paced":
      return "rate limited";
    case "timeout":
      return "timed out";
    case "invalid_response":
      return "bad answer";
    case "unavailable":
      return "unavailable";
    case "needs_key":
      return "needs key";
    case "needs_wallet":
      return "needs wallet";
  }
}

/** Providers that did not answer with an offer, e.g. "Raydium no route". */
export function missingProviders(outcomes: readonly ProviderOutcome[]): string[] {
  return outcomes
    .filter((o) => o.status !== "ok")
    .map((o) => `${sourceName(o.provider)} ${statusLabel(o.status)}`);
}

export interface OfferTableProps {
  book: QuoteBook;
  tokens: TokenLookup;
  selectedId: string | null;
  expandedId: string | null;
  /** First render's time for the countdowns (tests). */
  now?: number;
  disabled?: boolean;
  onSelect: (offerId: string) => void;
  onToggle: (offerId: string) => void;
}

const COLUMNS = ["Provider", "", "vs market (gross)", "Minimum", "Fees", "Expires", ""] as const;

/** Offers in rank order, on the one metric they are ranked by. */
export function OfferTable(props: OfferTableProps) {
  const { book, tokens, selectedId, expandedId, now, disabled = false, onSelect, onToggle } = props;
  const { rankedBy, rows } = rankedOffers(book);
  const out = mintUnit(book.request.buy, tokens);
  const chosen = selectedId ?? rows[0]?.offer.id ?? null;
  const missing = missingProviders(book.outcomes);
  return (
    <div className={styles["wrap"]}>
      <table className={styles["table"]} aria-label="Offers">
        <thead>
          <tr>
            {COLUMNS.map((header, i) => (
              <th
                key={header === "" ? `c${i}` : header}
                scope="col"
                className={cx(styles["th"], i > 0 && i < 6 && styles["numeric"])}
              >
                {i === 1 ? metricHeader(rankedBy) : header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ offer, metric }, index) => {
            const selected = offer.id === chosen;
            const expanded = offer.id === expandedId;
            const isBestNet = index === 0 && rankedBy === "net" && offer.net.net !== null;
            const why = vsMarketWhy(offer.vsMarket.reason, offer.vsMarket.gateKnown);
            const label = sourceName(offer.provider);
            return (
              <Fragment key={offer.id}>
                <tr className={selected ? styles["selected"] : undefined}>
                  <td className={styles["td"]}>
                    <button
                      type="button"
                      className={styles["pick"]}
                      aria-pressed={selected}
                      disabled={disabled}
                      onClick={() => onSelect(offer.id)}
                    >
                      <span className={styles["dot"]} aria-hidden="true" />
                      <ProviderLogo provider={offer.provider} label={label} />
                      <span className={styles["providerName"]}>{label}</span>
                      {isBestNet ? <Badge tone="positive">Best net</Badge> : null}
                    </button>
                  </td>
                  <td className={cx(styles["td"], styles["numeric"])}>
                    <Amount
                      raw={metric}
                      decimals={out.decimals}
                      symbol={out.symbol}
                      why={metricWhy(offer)}
                    />
                  </td>
                  <td className={cx(styles["td"], styles["numeric"])}>
                    <Bps
                      value={offer.vsMarket.costCentiBps}
                      why={why ?? "No market price"}
                      {...(why === null ? {} : { title: why })}
                    />
                  </td>
                  <td className={cx(styles["td"], styles["numeric"])}>
                    <Amount
                      raw={offer.floor.raw}
                      decimals={out.decimals}
                      why="Unknown token"
                      title="Signed on-chain minimum"
                    />
                  </td>
                  <td className={cx(styles["td"], styles["numeric"])}>
                    <Amount
                      raw={offer.net.fees}
                      decimals={out.decimals}
                      why="A fee could not be priced"
                    />
                  </td>
                  <td className={cx(styles["td"], styles["numeric"])}>
                    <Countdown until={offer.expiresAt} {...(now === undefined ? {} : { now })} />
                  </td>
                  <td className={styles["td"]}>
                    <button
                      type="button"
                      className={styles["toggle"]}
                      aria-expanded={expanded}
                      aria-label={`Details for ${sourceName(offer.provider)}`}
                      onClick={() => onToggle(offer.id)}
                    >
                      {expanded ? "▴" : "▾"}
                    </button>
                  </td>
                </tr>
                {expanded ? (
                  <tr className={styles["details"]}>
                    <td className={styles["td"]} colSpan={COLUMNS.length}>
                      <OfferDetails offer={offer} tokens={tokens} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {rankedBy === "gross" || missing.length > 0 ? (
        <div className={styles["foot"]}>
          <span>{missing.join(" · ")}</span>
          {rankedBy === "gross" ? (
            <Badge tone="warn" title="A fee could not be priced, so offers are ranked before fees">
              Ranked by gross
            </Badge>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
