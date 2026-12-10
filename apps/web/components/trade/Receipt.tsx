import { SOL_DECIMALS, SOL_MINT } from "@upb/core/fees";
import type { Raw } from "@upb/core/model/amount";
import type { FillRow } from "@upb/core/model/report";
import { feeDecimals, feeLabel, feeNote, feeSymbol, keyedFees } from "../../lib/report/ladder";
import { unpricedTitle } from "../../lib/report/reasons";
import { marketBeforeFill, receiptLadder } from "../../lib/trade/receipt";
import { sourceLine, sourceName, sourceNoteText } from "../../lib/ui/source-note";
import { Amount } from "../ui/Amount";
import { Badge } from "../ui/Badge";
import { Bps } from "../ui/Bps";
import { Card } from "../ui/Card";
import styles from "./Receipt.module.css";

export interface ReceiptProps {
  row: FillRow;
  /** The quote book's market out, when the page still holds the book this order came from. */
  bookMarketOut?: Raw | null;
}

/** The receipt: the gross ladder, fees apart, net, and the two market rows. */
export function Receipt({ row, bookMarketOut = null }: ReceiptProps) {
  const unit = { decimals: row.buy.decimals, symbol: row.buy.symbol };
  const before = marketBeforeFill(row);
  const reference = row.reference;
  return (
    <Card
      title="Receipt"
      aside={
        before.kind === "pending" ? (
          <Badge tone="warn" title="Waits until the candle before the fill is final">
            Pending
          </Badge>
        ) : undefined
      }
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
              ) : before.kind === "unpriced" ? (
                <Amount raw={null} decimals={null} why={unpricedTitle(before.reason)} />
              ) : (
                <Amount
                  raw={before.raw}
                  decimals={unit.decimals}
                  symbol={unit.symbol}
                  why="No reference"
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
              <Bps
                value={row.cost.vsMarketCentiBps}
                why={before.kind === "pending" ? "Pending" : "No reference"}
              />
              {reference !== null && reference.bandCentiBps !== null ? (
                <span className={styles["source"]}>
                  <Bps value={reference.bandCentiBps} band why="" />
                </span>
              ) : null}
            </td>
          </tr>
        </tbody>
      </table>
    </Card>
  );
}
