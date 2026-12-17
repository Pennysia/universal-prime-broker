"use client";

import type { MetaView } from "@upb/core/contract/meta";
import type { ExecutionMode } from "@upb/core/contract/order";
import { SOL_DECIMALS, SOL_MINT } from "@upb/core/fees";
import type { TokenInfo } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import { type RankedBy, rankMetric } from "@upb/core/rank";
import Link from "next/link";
import type { ReactNode } from "react";
import { providerPath } from "../../lib/providers/catalog";
import { sourceName } from "../../lib/ui/source-note";
import { FundsLine } from "../trade/FundsLine";
import { SlippageChips } from "../trade/SlippageChips";
import { Amount } from "../ui/Amount";
import styles from "./BuyBox.module.css";
import { ExecutionLaneToggle } from "./ExecutionLaneToggle";

export interface BuyBoxDetailsProps {
  readonly side: "buy" | "sell";
  readonly sellToken: TokenInfo;
  readonly buyToken: TokenInfo;
  readonly offer: Offer | null;
  readonly rankedBy: RankedBy;
  readonly loading: boolean;
  readonly locked: boolean;
  readonly slippageBps: number;
  readonly executionMode?: ExecutionMode | undefined;
  readonly meta: MetaView | null;
  readonly receivePicker: ReactNode;
  readonly onSlippageChange: (bps: number) => void;
  readonly onExecutionModeChange?: ((mode: ExecutionMode) => void) | undefined;
}

/** Collapsible `You get` disclosure in the BuyBox: minimum received, slippage, fees, best provider. */
export function BuyBoxDetails({
  side,
  sellToken,
  buyToken,
  offer,
  rankedBy,
  loading,
  locked,
  slippageBps,
  executionMode = "standard",
  meta,
  receivePicker,
  onSlippageChange,
  onExecutionModeChange,
}: BuyBoxDetailsProps) {
  const outMetric = offer === null ? null : rankMetric(offer, rankedBy);
  const protoFee =
    offer === null ? null : (offer.fees.find((f) => f.kind === "third_party") ?? null);
  const protoUnit =
    protoFee === null
      ? null
      : protoFee.amount.mint === sellToken.mint
        ? { decimals: sellToken.decimals, symbol: sellToken.symbol }
        : protoFee.amount.mint === buyToken.mint
          ? { decimals: buyToken.decimals, symbol: buyToken.symbol }
          : protoFee.amount.mint === SOL_MINT
            ? { decimals: SOL_DECIMALS, symbol: "SOL" }
            : { decimals: null, symbol: null };

  return (
    <details className={styles["disc"]} open>
      <summary className={styles["discSummary"]}>
        <span className={styles["discLabel"]}>You get</span>
        <span className={styles["discValue"]}>
          {offer !== null ? (
            <Amount
              raw={outMetric}
              decimals={buyToken.decimals}
              symbol={side === "buy" ? buyToken.symbol : null}
              why="A fee could not be priced"
            />
          ) : loading ? (
            <span className={styles["muted"]}>Quoting…</span>
          ) : (
            <span className={styles["muted"]}>—</span>
          )}
        </span>
        {side === "sell" ? <span className={styles["discPick"]}>{receivePicker}</span> : null}
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={styles["discChev"]}
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>

      <div className={styles["discBody"]}>
        <dl className={styles["kv"]}>
          <dt>Minimum received</dt>
          <dd>
            {offer !== null ? (
              <Amount
                raw={offer.floor.raw}
                decimals={buyToken.decimals}
                symbol={buyToken.symbol}
                why="Unknown token"
                title="Signed on-chain minimum output"
              />
            ) : (
              "—"
            )}
          </dd>

          <dt className={styles["kvMid"]}>Max slippage</dt>
          <dd className={styles["kvSlip"]}>
            <SlippageChips value={slippageBps} disabled={locked} onChange={onSlippageChange} />
          </dd>

          {onExecutionModeChange !== undefined ? (
            <>
              <dt className={styles["kvMid"]}>Execution</dt>
              <dd className={styles["kvSlip"]}>
                <ExecutionLaneToggle
                  value={executionMode}
                  disabled={locked}
                  onChange={onExecutionModeChange}
                />
              </dd>
            </>
          ) : null}

          <dt>Pennysia fee</dt>
          <dd>
            <span className={styles["muted"]} title="Pennysia charges 0% platform or referral fee">
              0%
            </span>
          </dd>

          <dt>Provider fee</dt>
          <dd>
            {offer === null ? (
              "—"
            ) : protoFee !== null && protoUnit !== null ? (
              <span title="Provider protocol fee (capped at 1.00%), already deducted from You get">
                <Amount
                  raw={protoFee.amount.raw}
                  decimals={protoUnit.decimals}
                  symbol={protoUnit.symbol}
                  why="Unknown token"
                />
                {protoFee.included === true ? (
                  <span className={styles["muted"]}> · included</span>
                ) : null}
              </span>
            ) : (
              <span
                className={styles["muted"]}
                title="No separate provider fee reported (capped at 1.00%; pool LP fees are built into the quote)"
              >
                None disclosed
              </span>
            )}
          </dd>

          <dt>Network fees</dt>
          <dd className={styles["kvFunds"]}>
            {offer !== null ? (
              <FundsLine offer={offer} sell={sellToken} buy={buyToken} meta={meta} />
            ) : (
              "—"
            )}
          </dd>

          <dt>Best provider</dt>
          <dd className={styles["kvProvider"]}>
            {offer !== null ? (
              <>
                <span className={styles["providerName"]}>{sourceName(offer.provider)}</span>
                <Link href={providerPath(offer.provider)} className={styles["profileLink"]}>
                  View profile ↗
                </Link>
              </>
            ) : (
              "—"
            )}
          </dd>
        </dl>
      </div>
    </details>
  );
}
