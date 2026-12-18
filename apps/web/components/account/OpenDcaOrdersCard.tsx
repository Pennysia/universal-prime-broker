"use client";

import { formatAmount } from "@upb/core/format";
import type { Mint } from "@upb/core/model/amount";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { useCallback, useEffect, useState } from "react";
import { shortAddress } from "../../lib/ui/links";
import type { WalletSigner } from "../../lib/wallet/signing";
import { cancelSpotDcaOrder, formatDcaInterval } from "../token/spot-dca-exec";
import { Badge } from "../ui/Badge";
import styles from "./Account.module.css";
import { parseBigIntString } from "./account-api";

export interface OpenSpotDcaOrderWire {
  readonly orderKey: string;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inDeposited: string;
  readonly inUsed: string;
  readonly outReceived: string;
  readonly inAmountPerCycle: string;
  readonly cycleFrequencySec: number;
  readonly status: string;
}

export interface OpenDcaOrdersCardProps {
  readonly wallet: string;
  readonly signer: WalletSigner | null;
  readonly initialOrders?: readonly OpenSpotDcaOrderWire[];
  readonly fetchFn?: typeof fetch;
}

function tokenLabel(mint: string): { readonly symbol: string; readonly decimals: number | null } {
  const found = reviewedToken(mint as Mint);
  return found !== null
    ? { symbol: found.symbol, decimals: found.decimals }
    : { symbol: shortAddress(mint), decimals: null };
}

function formatRaw(rawStr: string, decimals: number | null, symbol: string): string {
  const val = parseBigIntString(rawStr);
  if (val !== null && decimals !== null) return `${formatAmount(val, decimals)} ${symbol}`;
  return `${rawStr} ${symbol}`;
}

/** Active Recurring DCA schedules (`GET /api/v1/orders/dca`) with 1-click non-custodial cancel. */
export function OpenDcaOrdersCard({
  wallet,
  signer,
  initialOrders,
  fetchFn = fetch,
}: OpenDcaOrdersCardProps) {
  const [orders, setOrders] = useState<readonly OpenSpotDcaOrderWire[]>(initialOrders ?? []);
  const [loading, setLoading] = useState(initialOrders === undefined);
  const [error, setError] = useState<string | null>(null);
  const [cancellingKey, setCancellingKey] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchFn(
          `/api/v1/orders/dca?wallet=${encodeURIComponent(wallet)}`,
          signal === undefined ? undefined : { signal },
        );
        if (!res.ok) throw new Error("Could not load recurring DCA orders.");
        const body = (await res.json()) as { orders?: readonly OpenSpotDcaOrderWire[] };
        if (!signal?.aborted) setOrders(Array.isArray(body.orders) ? body.orders : []);
      } catch (err) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : "Could not load recurring DCA orders.");
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [wallet, fetchFn],
  );

  useEffect(() => {
    if (initialOrders !== undefined) return;
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [initialOrders, load]);

  if (!loading && error === null && orders.length === 0) return null;

  const handleCancel = async (orderKey: string) => {
    if (signer === null) return;
    setCancellingKey(orderKey);
    setNote(null);
    const res = await cancelSpotDcaOrder({ orderKey, signer, fetchFn });
    setCancellingKey(null);
    if (res.ok) {
      setNote(`DCA cancel submitted for ${shortAddress(orderKey)}`);
      setOrders((prev) => prev.filter((o) => o.orderKey !== orderKey));
    } else {
      setNote(res.error ?? "DCA cancel failed.");
    }
  };

  return (
    <section className={styles["card"]} aria-label="Recurring DCA orders">
      <div className={styles["cardHead"]}>
        <div className={styles["cardTitleGroup"]}>
          <h2 className={styles["cardTitle"]}>Recurring DCA</h2>
          <Badge tone="neutral">{orders.length} active</Badge>
        </div>
        <button type="button" className={styles["ghostBtn"]} onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {note !== null ? (
        <p className={styles["emptyBody"]} role="status">
          {note}
        </p>
      ) : null}

      {error !== null ? (
        <div className={styles["emptyState"]} role="alert">
          <p className={styles["emptyBody"]}>{error}</p>
        </div>
      ) : loading ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyBody"]}>Checking active Recurring DCA schedules…</p>
        </div>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Pair</th>
                <th scope="col" className={styles["numeric"]}>
                  Per cycle
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Progress
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => {
                const sell = tokenLabel(order.inputMint);
                const buy = tokenLabel(order.outputMint);
                const cancelling = cancellingKey === order.orderKey;
                return (
                  <tr key={order.orderKey}>
                    <td>
                      <div className={styles["pairCell"]}>
                        <span className={styles["pairTitle"]}>
                          {sell.symbol} → {buy.symbol}
                        </span>
                        <span className={styles["pairSub"]}>
                          {formatDcaInterval(order.cycleFrequencySec)} ·{" "}
                          {shortAddress(order.orderKey)}
                        </span>
                      </div>
                    </td>
                    <td className={styles["numeric"]}>
                      {formatRaw(order.inAmountPerCycle, sell.decimals, sell.symbol)}
                    </td>
                    <td className={styles["numeric"]}>
                      {formatRaw(order.inUsed, sell.decimals, sell.symbol)} /{" "}
                      {formatRaw(order.inDeposited, sell.decimals, sell.symbol)}
                    </td>
                    <td className={styles["numeric"]}>
                      <button
                        type="button"
                        className={styles["closePosBtn"]}
                        disabled={signer === null || cancelling}
                        onClick={() => void handleCancel(order.orderKey)}
                      >
                        {cancelling ? "Cancelling…" : "Cancel"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
