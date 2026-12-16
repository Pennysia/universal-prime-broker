"use client";

import type { AnyErrorCode } from "@upb/core/contract/errors";
import type { AttributionLine } from "@upb/core/contract/meta";
import { formatBps } from "@upb/core/format";
import type { CentiBps, TokenInfo } from "@upb/core/model/amount";
import type { Offer, QuoteBook } from "@upb/core/model/offer";
import { type RankedBy, vsBestCentiBps } from "@upb/core/rank";
import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { providerPath, providerProfile } from "../../lib/providers/catalog";
import { hopLabel, rankedOffers, type TokenLookup } from "../../lib/trade/offers";
import { cx } from "../../lib/ui/cx";
import { errorCopy } from "../../lib/ui/errors";
import { sourceName } from "../../lib/ui/source-note";
import { OfferDetails } from "../trade/OfferDetails";
import { ReferenceLine } from "../trade/ReferenceLine";
import { Amount } from "../ui/Amount";
import { ProviderLogo } from "../ui/ProviderLogo";
import { PerpOffersTable, type PerpOffersTableProps } from "./PerpOffersTable";
import { OFFER_FILTER_TABS, type OfferFilterGroup, offerGroupOf } from "./provider-groups";
import styles from "./TokenOffersPanel.module.css";

export interface TokenOffersPanelProps {
  readonly embedded?: boolean;
  readonly mode: "spot" | "perp";
  readonly symbol: string;
  readonly book: QuoteBook | null;
  readonly tokens: TokenLookup;
  readonly selectedOfferId: string | null;
  readonly expandedOfferId: string | null;
  readonly locked: boolean;
  readonly loading: boolean;
  readonly quoteError: AnyErrorCode | null;
  readonly attribution: readonly AttributionLine[] | null;
  readonly onRefresh: () => void;
  readonly onSelectOffer: (id: string) => void;
  readonly onToggleOffer: (id: string) => void;
  readonly perp?: Omit<PerpOffersTableProps, "symbol">;
}

function secondsUntil(expiresAt: number | null): number | null {
  return expiresAt === null ? null : Math.max(Math.ceil((expiresAt - Date.now()) / 1000), 0);
}

function gapLabel(offer: Offer, best: Offer | null, rankedBy: RankedBy): string {
  if (best === null) return "—";
  if (offer.id === best.id) return "Best";
  const diff = vsBestCentiBps(offer, best, rankedBy);
  if (diff === null) return "—";
  return diff <= 0n ? "Best" : formatBps(-diff as CentiBps);
}

function routeSummary(offer: Offer): string | null {
  const { hops } = offer.route;
  if (hops.length === 0) return null;
  return hops.length === 1 && hops[0]
    ? hops[0].venue
    : hops.map((h) => hopLabel(h.venue, h.shareBps)).join(" · ");
}

/** Visible `Available offers (N)` comparison panel; switches to perp offers at >1x. */
export function TokenOffersPanel(props: TokenOffersPanelProps) {
  const { mode, symbol, book, tokens, selectedOfferId, expandedOfferId, locked, loading } = props;
  const embedded = props.embedded ?? false;
  const [filter, setFilter] = useState<OfferFilterGroup>("all");
  const [secsLeft, setSecsLeft] = useState<number | null>(() =>
    secondsUntil(book?.expiresAt ?? null),
  );

  useEffect(() => {
    if (mode !== "spot" || book === null) {
      setSecsLeft(null);
      return;
    }
    const tick = () => {
      if (document.visibilityState === "visible") setSecsLeft(secondsUntil(book.expiresAt));
    };
    tick();
    const id = window.setInterval(tick, 1_000);
    return () => window.clearInterval(id);
  }, [mode, book]);

  if (mode === "perp") {
    const p = props.perp;
    return (
      <PerpOffersTable
        embedded={embedded}
        symbol={symbol}
        previews={p?.previews ?? []}
        loading={p?.loading ?? false}
        live={p?.live ?? false}
        error={p?.error ?? null}
        selectedVenue={p?.selectedVenue ?? null}
        {...(p?.refusals ? { refusals: p.refusals } : {})}
        {...(p?.markets ? { markets: p.markets } : {})}
        onSelectVenue={p?.onSelectVenue}
        onRefresh={p?.onRefresh}
      />
    );
  }

  const ranked = book === null ? null : rankedOffers(book);
  const allRows = ranked?.rows ?? [];
  const rankedBy: RankedBy = ranked?.rankedBy ?? "net";
  const bestOffer = allRows[0]?.offer ?? null;
  const visibleRows =
    filter === "all" ? allRows : allRows.filter((r) => offerGroupOf(r.offer.provider) === filter);
  const buyToken: TokenInfo | null = book ? tokens(book.request.buy) : null;
  const buySymbol = buyToken?.symbol ?? symbol;
  const buyDecimals = buyToken?.decimals ?? 6;
  const metaText =
    allRows.length > 0
      ? `${allRows.length} ${allRows.length === 1 ? "quote" : "quotes"} · ranked by best receive`
      : loading
        ? "Quoting live Solana venues…"
        : "Live venue quotes";

  return (
    <section
      className={embedded ? styles["embedded"] : styles["card"]}
      aria-label={`Available offers for ${symbol}`}
    >
      <div className={styles["header"]}>
        {embedded ? (
          <span className={styles["metaLine"]}>{metaText}</span>
        ) : (
          <h2 className={styles["title"]}>Available offers ({allRows.length})</h2>
        )}
        <div className={styles["refreshRow"]}>
          {secsLeft !== null ? (
            <span className={styles["countdown"]}>New quotes in {secsLeft}s</span>
          ) : loading ? (
            <span>Quoting…</span>
          ) : null}
          <button
            type="button"
            className={styles["refreshBtn"]}
            disabled={locked || loading}
            onClick={props.onRefresh}
          >
            Refresh
          </button>
        </div>
      </div>

      <div className={styles["filters"]} role="tablist" aria-label="Filter offer providers">
        {OFFER_FILTER_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            className={cx(styles["filterPill"], filter === tab.id && styles["filterPillOn"])}
            onClick={() => setFilter(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {props.quoteError !== null ? (
        <p className={styles["error"]} role="alert">
          {errorCopy(props.quoteError, "read").line}
        </p>
      ) : visibleRows.length === 0 ? (
        <p className={styles["empty"]}>
          {loading
            ? "Quoting live Solana venues…"
            : allRows.length > 0
              ? "No offers in this provider category."
              : "Enter an amount in the trade box to compare live offers across venues."}
        </p>
      ) : (
        <>
          <div className={styles["tableWrap"]}>
            <table className={styles["table"]}>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Provider</th>
                  <th scope="col" className={styles["end"]}>
                    Minimum receive ({buySymbol})
                  </th>
                  <th scope="col" className={styles["end"]}>
                    Quote / vs Best
                  </th>
                  <th scope="col" className={styles["end"]}>
                    Detail
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map(({ offer, rank, metric }) => {
                  const selected = offer.id === selectedOfferId;
                  const expanded = offer.id === expandedOfferId;
                  const name = providerProfile(offer.provider)?.name ?? sourceName(offer.provider);
                  const gap = gapLabel(offer, bestOffer, rankedBy);
                  const routeText = routeSummary(offer);
                  return (
                    <Fragment key={offer.id}>
                      <tr
                        className={cx(styles["row"], selected && styles["rowSelected"])}
                        onClick={() => !locked && props.onSelectOffer(offer.id)}
                      >
                        <td className={styles["rank"]}>{rank}</td>
                        <td>
                          <span className={styles["providerCell"]}>
                            <ProviderLogo provider={offer.provider} label={name} size={20} />
                            <span className={styles["providerName"]}>{name}</span>
                            {routeText && <span className={styles["routeTag"]}>{routeText}</span>}
                          </span>
                        </td>
                        <td className={styles["end"]}>
                          <span className={styles["amountStack"]}>
                            <span className={styles["amountMain"]}>
                              <Amount
                                raw={offer.floor.raw}
                                decimals={buyDecimals}
                                symbol={null}
                                why="Unknown token"
                              />
                            </span>
                            {metric !== null ? (
                              <span className={styles["amountSub"]}>
                                Est.{" "}
                                <Amount
                                  raw={metric}
                                  decimals={buyDecimals}
                                  symbol={null}
                                  why="Unpriced fee"
                                />
                              </span>
                            ) : null}
                          </span>
                        </td>
                        <td className={styles["end"]}>
                          {gap === "Best" ? (
                            <span className={styles["bestPill"]}>Best</span>
                          ) : (
                            <span className={styles["gapText"]}>{gap}</span>
                          )}
                        </td>
                        <td className={styles["end"]}>
                          <span className={styles["detailCell"]}>
                            <Link
                              href={providerPath(offer.provider)}
                              className={styles["viewLink"]}
                              onClick={(e) => e.stopPropagation()}
                            >
                              View ↗
                            </Link>
                            <button
                              type="button"
                              className={styles["expandBtn"]}
                              aria-expanded={expanded}
                              aria-label={`${expanded ? "Hide" : "Show"} ${name} quote breakdown`}
                              onClick={(e) => {
                                e.stopPropagation();
                                props.onToggleOffer(offer.id);
                              }}
                            >
                              {expanded ? "−" : "+"}
                            </button>
                          </span>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr className={styles["breakdownRow"]}>
                          <td colSpan={5}>
                            <div className={styles["breakdown"]}>
                              <span>
                                Guard: <strong>{offer.floor.enforcedBy}</strong>
                              </span>
                              <span>
                                vs Market: <strong>{formatBps(offer.vsMarket.costCentiBps)}</strong>
                              </span>
                            </div>
                            <OfferDetails offer={offer} tokens={tokens} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {book !== null ? (
            <div className={styles["footNote"]}>
              <ReferenceLine book={book} tokens={tokens} attribution={props.attribution} />
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
