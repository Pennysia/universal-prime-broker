import type { Check } from "@upb/core/model/order";
import { mintUnit, type TokenLookup } from "../../lib/trade/offers";
import { checkLabel } from "../../lib/trade/order-copy";
import { Amount } from "../ui/Amount";
import styles from "./OrderProgress.module.css";

export interface ChecksListProps {
  checks: readonly Check[];
  /** Decimals and symbols for the amounts the checks name. */
  tokens: TokenLookup;
}

/**
 * The server's passed checks: a label, the server's text, and each amount it names with the
 * token's decimals and symbol (raw base units are never shown as they are).
 */
export function ChecksList({ checks, tokens }: ChecksListProps) {
  if (checks.length === 0) return null;
  return (
    <ul className={styles["checks"]} aria-label="Checks">
      {checks.map((check) => (
        <li key={check.id} className={styles["check"]}>
          <span className={styles["ok"]} aria-hidden="true">
            ✓
          </span>
          <span>{checkLabel(check.id)}</span>
          <span className={styles["detail"]}>
            {check.detail}
            {check.amounts.map(({ label, amount }) => {
              const unit = mintUnit(amount.mint, tokens);
              return (
                <span key={label} className={styles["checkAmount"]}>
                  {label}{" "}
                  <Amount
                    raw={amount.raw}
                    decimals={unit.decimals}
                    symbol={unit.symbol}
                    why="Unknown token"
                    exact
                  />
                </span>
              );
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}
