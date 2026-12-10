import { DASH } from "@upb/core/format";
import styles from "./Figure.module.css";

/** An unknown value: "—", with the reason on hover. Never 0. */
export function Unknown({ why }: { why: string }) {
  return (
    <span className={styles["unknown"]} title={why}>
      {DASH}
    </span>
  );
}
