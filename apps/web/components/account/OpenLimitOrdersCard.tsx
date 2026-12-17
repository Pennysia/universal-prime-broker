"use client";

import { formatAmount } from "@upb/core/format";
import type { Mint } from "@upb/core/model/amount";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { useCallback, useEffect, useState } from "react";
import { shortAddress } from "../../lib/ui/links";
import type { WalletSigner } from "../../lib/wallet/signing";
import { cancelSpotLimitOrder } from "../token/spot-advanced-exec";
import { Badge } from "../ui/Badge";
import styles from "./Account.module.css";
import { parseBigIntString } from "./account-api";

export interface OpenSpotLimitOrderWire {
  readonly orderKey: string;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly makingAmount: string;
  readonly takingAmount: string;
  readonly remainingMakingAmount: string;
  readonly remainingTakingAmount: string;
  readonly createdAt: string | null;
  readonly expiredAt: string | null;
  readonly status: string;
}

export interface OpenLimitOrdersCardProps {
  readonly wallet: string;
  readonly signer: WalletSigner | null;
  readonly filterMint?: string | undefined;
  readonly initialOrders?: readonly OpenSpotLimitOrderWire[];
  readonly fetchFn?: typeof fetch;
}

function tokenLabel(mint: string): { readonly symbol: string; readonly decimals: number | null } {
  const found = reviewedToken(mint as Mint);
  return found !== null
    ? { symbol: found.symbol, decimals: found.decimals }
    : { symbol: shortAddress(mint), decimals: null };
}

function formatRawOrRawStr(rawStr: string, decimals: number | null, symbol: string): string {
  const val = parseBigIntString(rawStr);
  if (val !== null && decimals !== null) return `${formatAmount(val, decimals)} ${symbol}`;
  return `${rawStr} ${symbol}`;
}

/** Unified active Spot Limit Orders manager (`GET /api/v1/orders/limit`) with 1-click Cancel. */
export function OpenLimitOrdersCard({
  wallet,
  signer,
  filterMint,
  initialOrders,
  fetchFn = fetch,
}: OpenLimitOrdersCardProps) {
  const [orders, setOrders] = useState<readonly OpenSpotLimitOrderWire[]>(initialOrders ?? []);
  const [loading, setLoading] = useState(initialOrders === undefined);
  const [error, setError] = useState<string | null>(null);
  const [cancellingKey, setCancellingKey] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const url = `/api/v1/orders/limit?wallet=${encodeURIComponent(wallet)}`;
        const res = await fetchFn(url, signal === undefined ? undefined : { signal });
        if (!res.ok) throw new Error("Could not load open limit orders.");
        const body = (await res.json()) as { orders?: readonly OpenSpotLimitOrderWire[] };
        if (!signal?.aborted) setOrders(Array.isArray(body.orders) ? body.orders : []);
      } catch (err) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : "Could not load open limit orders.");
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

  const visible =
    filterMint === undefined
      ? orders
      : orders.filter((o) => o.inputMint === filterMint || o.outputMint === filterMint);

  const handleCancel = async (orderKey: string) => {
    if (signer === null) return;
    setCancellingKey(orderKey);
    setNote(null);
    const res = await cancelSpotLimitOrder({ orderKey, signer, fetchFn });
    setCancellingKey(null);
    if (res.ok) {
      setNote(`Cancel submitted for order ${shortAddress(orderKey)}`);
      setOrders((prev) => prev.filter((o) => o.orderKey !== orderKey));
    } else {
      setNote(res.error ?? "Cancel failed.");
    }
  };

  return (
    <section className={styles["card"]} aria-label="Open limit orders">
      <div className={styles["cardHead"]}>
        <div className={styles["cardTitleGroup"]}>
          <h2 className={styles["cardTitle"]}>Open limit orders</h2>
          <Badge tone="neutral">{visible.length} active</Badge>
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
          <p className={styles["emptyBody"]}>Checking active Spot limit orders…</p>
        </div>
      ) : visible.length === 0 ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyTitle"]}>No active Spot limit orders</p>
          <p className={styles["emptyBody"]}>
            Limit orders placed on any token page via Jupiter Trigger appear here with 1-click
            non-custodial cancel.
          </p>
        </div>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Pair</th>
                <th scope="col" className={styles["numeric"]}>
                  Selling
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Target receive
                </th>
                <th scope="col">Status</th>
                <th scope="col" className={styles["numeric"]}>
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((order) => {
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
                          Jupiter Trigger · {shortAddress(order.orderKey)}
                        </span>
                      </div>
                    </td>
                    <td className={styles["numeric"]}>
                      {formatRawOrRawStr(order.remainingMakingAmount, sell.decimals, sell.symbol)}
                    </td>
                    <td className={styles["numeric"]}>
                      {formatRawOrRawStr(order.remainingTakingAmount, buy.decimals, buy.symbol)}
                    </td>
                    <td>
                      <Badge tone="accent">{order.status}</Badge>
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
