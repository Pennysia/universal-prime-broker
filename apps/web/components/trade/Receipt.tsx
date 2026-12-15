import { SOL_DECIMALS, SOL_MINT } from "@upb/core/fees";
import type { Raw } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";
import type { FillRow } from "@upb/core/model/report";
import Link from "next/link";
import { feeDecimals, feeLabel, feeNote, feeSymbol, keyedFees } from "../../lib/report/ladder";
import { unpricedLabel, unpricedTitle } from "../../lib/report/reasons";
import { type BeforeFill, marketBeforeFill, receiptLadder } from "../../lib/trade/receipt";
import { sourceLine, sourceName, sourceNoteText } from "../../lib/ui/source-note";
import { ExecutionScorecard, type ScorecardDeliverySummary } from "../order/ExecutionScorecard";
import { Amount } from "../ui/Amount";
import { Badge } from "../ui/Badge";
import { Bps } from "../ui/Bps";
import { Card } from "../ui/Card";
import styles from "./Receipt.module.css";

export interface ReceiptProps {
  row: FillRow;
  /** The quote book's market out, when the page still holds the book this order came from. */
  bookMarketOut?: Raw | null;
  /** Executing provider id for the venue beat-quote rate lookup in ExecutionScorecard. */
  provider?: ProviderId;
  /** Optional preloaded `/api/v1/delivery` summary for tests or SSR. */
  initialDelivery?: ScorecardDeliverySummary | null;
}

/** The card's status: pending, or the report's label for a fill that is not scored. */
function Status({ before }: { before: BeforeFill }) {
  if (before.kind === "pending") {
    return (
      <Badge tone="warn" title="Waits until the candle before the fill is final">
        Pending
      </Badge>
    );
  }
  if (before.kind === "unpriced") {
    return (
      <Badge tone="warn" title={unpricedTitle(before.reason)}>
        {unpricedLabel(before.reason)}
      </Badge>
    );
  }
  return null;
}

/** Why vs market is missing: pending, the row's reason, or no reference. */
function vsMarketWhy(before: BeforeFill): string {
  if (before.kind === "pending") return "Pending";
  if (before.kind === "unpriced") return unpricedTitle(before.reason);
  return "No reference";
}

/** Post-trade execution quality grade derived from CoinGecko candle reference bps. */
function executionVerdict(
  vsMarketCentiBps: bigint | null,
): { label: string; tone: "positive" | "neutral" | "warn" } | null {
  if (vsMarketCentiBps === null) return null;
  if (vsMarketCentiBps <= 0n) return { label: "Beat market", tone: "positive" };
  if (vsMarketCentiBps <= 2500n) return { label: "Tight fill", tone: "positive" };
  if (vsMarketCentiBps <= 7500n) return { label: "Fair fill", tone: "neutral" };
  return { label: "High impact", tone: "warn" };
}

/** The receipt: the gross ladder, fees apart, net, market rows, and Execution Scorecard. */
export function Receipt({ row, bookMarketOut = null, provider, initialDelivery }: ReceiptProps) {
  const unit = { decimals: row.buy.decimals, symbol: row.buy.symbol };
  const before = marketBeforeFill(row);
  const reference = row.reference;
  const verdict = before.kind === "priced" ? executionVerdict(row.cost.vsMarketCentiBps) : null;
  return (
    <>
      <Card
        title="Receipt"
        aside={before.kind === "priced" ? undefined : <Status before={before} />}
      >
        <table className={styles["ladder"]} aria-label="Receipt">
          <tbody>
            {receiptLadder(row, bookMarketOut).map((step) => (
              <tr key={step.id}>
                <th scope="row" className={styles["label"]}>
                  {step.label}
                  {step.source !== null ? (
                    <span className={styles["source"]} title={sourceLine(step.source.source)}>
                      {sourceName(step.source.source.id)}
                    </span>
                  ) : null}
                </th>
                <td className={styles["value"]}>
                  <Amount
                    raw={step.raw}
                    decimals={unit.decimals}
                    symbol={unit.symbol}
                    why={step.why}
                    exact
                  />
                </td>
              </tr>
            ))}
            {keyedFees(row.fees).map(({ key, fee }) => {
              const note = feeNote(fee);
              const decimals =
                feeDecimals(fee, row) ?? (fee.amount.mint === SOL_MINT ? SOL_DECIMALS : null);
              return (
                <tr key={key} className={styles["fee"]}>
                  <th scope="row" className={styles["label"]}>
                    {feeLabel(fee.kind)}
                    {note === null ? null : <span className={styles["source"]}>{note}</span>}
                  </th>
                  <td className={styles["value"]}>
                    <Amount
                      raw={fee.amount.raw}
                      decimals={decimals}
                      symbol={feeSymbol(fee, row)}
                      why="Unknown token"
                    />
                  </td>
                </tr>
              );
            })}
            <tr className={styles["net"]}>
              <th scope="row" className={styles["label"]}>
                Net
              </th>
              <td className={styles["value"]}>
                <Amount
                  raw={row.landedNet}
                  decimals={unit.decimals}
                  symbol={unit.symbol}
                  why="A fee could not be priced"
                  exact
                />
              </td>
            </tr>
            <tr className={styles["market"]}>
              <th scope="row" className={styles["label"]}>
                Market before fill
                {reference !== null ? (
                  <span
                    className={styles["source"]}
                    title={sourceNoteText(reference.price.source, reference.evidence)}
                  >
                    {sourceName(reference.price.source.id)} · ≤ {reference.ageUpperS} s
                  </span>
                ) : null}
              </th>
              <td className={styles["value"]}>
                {before.kind === "pending" ? (
                  <span className={styles["pending"]}>pending</span>
                ) : (
                  <Amount
                    raw={before.raw}
                    decimals={unit.decimals}
                    symbol={unit.symbol}
                    why={vsMarketWhy(before)}
                    exact
                  />
                )}
              </td>
            </tr>
            <tr className={styles["market"]}>
              <th scope="row" className={styles["label"]}>
                Landed vs market
              </th>
              <td className={styles["value"]}>
                <Bps value={row.cost.vsMarketCentiBps} why={vsMarketWhy(before)} />
                {reference !== null && reference.bandCentiBps !== null ? (
                  <span className={styles["source"]}>
                    <Bps value={reference.bandCentiBps} band why="" />
                  </span>
                ) : null}
              </td>
            </tr>
          </tbody>
        </table>
        <div className={styles["postFooter"]}>
          <div className={styles["verdictGroup"]}>
            {verdict !== null ? <Badge tone={verdict.tone}>{verdict.label}</Badge> : null}
            <span>Post-trade review</span>
          </div>
          <div className={styles["postLinks"]}>
            <Link href="/report" className={styles["postLink"]}>
              Audit wallet fills →
            </Link>
            <Link href="/portfolio" className={styles["postLink"]}>
              Portfolio analytics →
            </Link>
          </div>
        </div>
      </Card>
      <ExecutionScorecard row={row} provider={provider} initialDelivery={initialDelivery} />
    </>
  );
}
