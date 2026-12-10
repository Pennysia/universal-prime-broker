import type { MetaView } from "@upb/core/contract/meta";
import { SOL_DECIMALS, SOL_MINT, SOL_RESERVE_LAMPORTS } from "@upb/core/fees";
import { formatAmount } from "@upb/core/format";
import type { TokenInfo } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import { fundsNeeded } from "../../lib/trade/funds";
import { Amount } from "../ui/Amount";
import { Unknown } from "../ui/Unknown";
import styles from "./FundsLine.module.css";

export interface FundsLineProps {
  offer: Offer;
  sell: TokenInfo;
  buy: TokenInfo;
  meta: MetaView | null;
}

/** "Needs ≤ 1.0121 SOL": what the wallet must hold for this order, with the parts on hover. */
export function FundsLine({ offer, sell, buy, meta }: FundsLineProps) {
  const need = fundsNeeded(offer, buy, meta);
  if (!need.known) {
    return (
      <p className={styles["line"]}>
        <span className={styles["label"]}>Needs</span>
        <Unknown why={need.why} />
      </p>
    );
  }
  const title = `Fees, account rent (refundable) and a ${formatAmount(SOL_RESERVE_LAMPORTS, SOL_DECIMALS)} SOL reserve${sell.mint === SOL_MINT ? ", plus the amount" : ""}; the output account may already exist`;
  return (
    <p className={styles["line"]}>
      <span className={styles["label"]}>Needs</span>
      {sell.mint === SOL_MINT ? null : (
        <>
          <Amount raw={need.token} decimals={sell.decimals} symbol={sell.symbol} why="" />
          <span className={styles["plus"]}>+</span>
        </>
      )}
      <span className={styles["bound"]}>≤</span>
      <Amount raw={need.sol} decimals={SOL_DECIMALS} symbol="SOL" why="" title={title} />
    </p>
  );
}
