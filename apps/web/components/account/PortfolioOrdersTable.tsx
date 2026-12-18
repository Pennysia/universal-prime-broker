"use client";

import { DASH, formatAmount } from "@upb/core/format";
import type { Mint } from "@upb/core/model/amount";
import type { OrderState } from "@upb/core/model/order";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { providerProfile } from "../../lib/providers/catalog";
import { shortAddress } from "../../lib/ui/links";
import { Badge, type BadgeTone } from "../ui/Badge";
import styles from "./Account.module.css";
import {
  type PortfolioOrdersPageWire,
  type PortfolioOrderWire,
  parseBigIntString,
} from "./account-api";

export interface PortfolioOrdersTableProps {
  readonly wallet: string;
  readonly initialData?: PortfolioOrdersPageWire;
  readonly fetchFn?: typeof fetch;
}

const PAGE_SIZE = 25;

function stateMeta(state: OrderState): { readonly label: string; readonly tone: BadgeTone } {
  switch (state) {
    case "landed":
      return { label: "Landed", tone: "positive" };
    case "submitted":
      return { label: "Submitted", tone: "accent" };
    case "submitting":
      return { label: "Submitting", tone: "accent" };
    case "built":
      return { label: "Built", tone: "neutral" };
    case "failed":
      return { label: "Failed", tone: "negative" };
    case "expired":
      return { label: "Expired", tone: "warn" };
  }
}

function tokenMeta(mint: string): { readonly symbol: string; readonly decimals: number | null } {
  const found = reviewedToken(mint as Mint);
  if (found !== null) return { symbol: found.symbol, decimals: found.decimals };
  return { symbol: shortAddress(mint), decimals: null };
}

function formatUtcTimestamp(ms: number): { readonly iso: string; readonly text: string } | null {
  if (!Number.isFinite(ms) || ms < 0) return null;
  const iso = new Date(ms).toISOString();
  return { iso, text: `${iso.slice(0, 16).replace("T", " ")} UTC` };
}

function formatOutputCell(order: PortfolioOrderWire): {
  readonly amountText: string;
  readonly label: string | null;
} {
  const buy = tokenMeta(order.terms.expectedOut.mint);
  const landedRawText = order.receipt?.row.landedNet ?? order.receipt?.row.buy?.raw ?? null;
  const landedRaw = parseBigIntString(landedRawText);
  if (landedRaw !== null && buy.decimals !== null) {
    return { amountText: `${formatAmount(landedRaw, buy.decimals)} ${buy.symbol}`, label: null };
  }
  const expectedRaw = parseBigIntString(order.terms.expectedOut.raw);
  if (expectedRaw !== null && buy.decimals !== null) {
    return {
      amountText: `${formatAmount(expectedRaw, buy.decimals)} ${buy.symbol}`,
      label: order.state === "landed" ? null : "Quoted",
    };
  }
  return { amountText: DASH, label: null };
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/** Recent swap order history table wired to `/api/v1/portfolio/:wallet/orders` with CSV export. */
export function PortfolioOrdersTable({
  wallet,
  initialData,
  fetchFn = defaultFetch,
}: PortfolioOrdersTableProps) {
  const [data, setData] = useState<PortfolioOrdersPageWire | null>(initialData ?? null);
  const [loading, setLoading] = useState<boolean>(initialData === undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(
    async (offset: number, append: boolean, signal?: AbortSignal) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const url = `/api/v1/portfolio/${encodeURIComponent(wallet)}/orders?limit=${PAGE_SIZE}&offset=${offset}`;
        const res = await fetchFn(url, signal === undefined ? undefined : { signal });
        if (!res.ok) throw new Error("Could not load order history.");
        const page = (await res.json()) as PortfolioOrdersPageWire;
        if (signal?.aborted) return;
        setData((prev) =>
          append && prev !== null ? { ...page, orders: [...prev.orders, ...page.orders] } : page,
        );
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load order history.");
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [wallet, fetchFn],
  );

  useEffect(() => {
    if (initialData !== undefined) return;
    const ctrl = new AbortController();
    void loadOrders(0, false, ctrl.signal);
    return () => ctrl.abort();
  }, [initialData, loadOrders]);

  const csvHref = `/api/v1/portfolio/${encodeURIComponent(wallet)}/orders?format=csv&limit=100`;
  const koinlyHref = `/api/v1/portfolio/${encodeURIComponent(wallet)}/orders?format=koinly&limit=100`;
  const orders = data?.orders ?? [];

  return (
    <section className={styles["card"]} aria-label="Order history">
      <div className={styles["cardHead"]}>
        <div className={styles["cardTitleGroup"]}>
          <h2 className={styles["cardTitle"]}>Order history</h2>
          {data !== null ? <Badge tone="neutral">{data.total} orders</Badge> : null}
        </div>
        <div className={styles["actions"]}>
          <a
            href={koinlyHref}
            download={`pennysia-koinly-${wallet}.csv`}
            className={styles["csvLink"]}
          >
            Tax CSV (Koinly)
          </a>
          <a href={csvHref} download={`orders-${wallet}.csv`} className={styles["csvLink"]}>
            Export CSV
          </a>
        </div>
      </div>

      {error !== null ? (
        <div className={styles["emptyState"]} role="alert">
          <p className={styles["emptyTitle"]}>{error}</p>
          <div className={styles["actions"]}>
            <button
              type="button"
              className={styles["ghostBtn"]}
              onClick={() => void loadOrders(0, false)}
            >
              Retry
            </button>
          </div>
        </div>
      ) : loading ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyBody"]}>Loading order history…</p>
        </div>
      ) : orders.length === 0 ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyTitle"]}>No swap orders yet</p>
          <p className={styles["emptyBody"]}>
            Swaps executed from this wallet appear here with their provider, output, and receipt.
          </p>
        </div>
      ) : (
        <>
          <div className={styles["tableWrap"]}>
            <table className={styles["table"]}>
              <thead>
                <tr>
                  <th scope="col">Pair</th>
                  <th scope="col">Provider</th>
                  <th scope="col">State</th>
                  <th scope="col" className={styles["numeric"]}>
                    Output
                  </th>
                  <th scope="col">Time</th>
                  <th scope="col" className={styles["numeric"]}>
                    Receipt
                  </th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const sell = tokenMeta(order.terms.sell.mint);
                  const buy = tokenMeta(order.terms.expectedOut.mint);
                  const sellRaw = parseBigIntString(order.terms.sell.raw);
                  const sellDisplay =
                    sellRaw !== null && sell.decimals !== null
                      ? `${formatAmount(sellRaw, sell.decimals)} ${sell.symbol}`
                      : null;
                  const providerName = providerProfile(order.provider)?.name ?? order.provider;
                  const badge = stateMeta(order.state);
                  const output = formatOutputCell(order);
                  const stamp = formatUtcTimestamp(order.settledAt ?? order.createdAt);

                  return (
                    <tr key={order.orderId}>
                      <td>
                        <div className={styles["pairCell"]}>
                          <span className={styles["pairTitle"]}>
                            {sell.symbol} → {buy.symbol}
                          </span>
                          {sellDisplay !== null ? (
                            <span className={styles["pairSub"]}>Sold {sellDisplay}</span>
                          ) : null}
                        </div>
                      </td>
                      <td>{providerName}</td>
                      <td>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </td>
                      <td className={styles["numeric"]}>
                        <div className={styles["pairCell"]}>
                          <span>{output.amountText}</span>
                          {output.label !== null ? (
                            <span className={styles["pairSub"]}>{output.label}</span>
                          ) : null}
                        </div>
                      </td>
                      <td className={styles["timeCell"]}>
                        {stamp !== null ? <time dateTime={stamp.iso}>{stamp.text}</time> : DASH}
                      </td>
                      <td className={styles["numeric"]}>
                        <Link
                          href={`/order/${encodeURIComponent(order.orderId)}`}
                          className={styles["orderLink"]}
                        >
                          View →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {data?.hasMore === true ? (
            <div className={styles["actions"]}>
              <button
                type="button"
                className={styles["ghostBtn"]}
                disabled={loadingMore}
                onClick={() => void loadOrders(orders.length, true)}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
