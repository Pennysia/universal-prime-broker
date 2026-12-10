import type { Check } from "@upb/core/model/order";
import { checkLabel } from "../../lib/trade/order-copy";
import styles from "./OrderProgress.module.css";

/** The server's passed checks: a label and the server's detail for each. */
export function ChecksList({ checks }: { checks: readonly Check[] }) {
  if (checks.length === 0) return null;
  return (
    <ul className={styles["checks"]} aria-label="Checks">
      {checks.map((check) => (
        <li key={check.id} className={styles["check"]}>
          <span className={styles["ok"]} aria-hidden="true">
            ✓
          </span>
          <span>{checkLabel(check.id)}</span>
          <span className={styles["detail"]}>{check.detail}</span>
        </li>
      ))}
    </ul>
  );
}
