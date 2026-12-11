import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./PromoShell.module.css";

export type PromoTone = "blue" | "violet" | "green" | "red" | "orange" | "teal" | "amber";

export interface PromoConfig {
  readonly tone: PromoTone;
  readonly lead: string;
  readonly note: string;
  readonly href: string;
  readonly ctaLabel?: string;
}

export interface PromoShellProps {
  readonly promo: PromoConfig | null;
  readonly children: ReactNode;
}

/** Colored promo shell with top banner strip and rounded neutral card surface. */
export function PromoShell({ promo, children }: PromoShellProps) {
  if (!promo) return <>{children}</>;
  return (
    <div className={cx(styles["shell"], styles[promo.tone])}>
      <div className={styles["strip"]}>
        <span className={styles["lead"]}>{promo.lead}</span>
        <span className={styles["sep"]} aria-hidden="true" />
        <span className={styles["note"]}>{promo.note}</span>
        <Link href={promo.href} className={styles["cta"]} prefetch={false}>
          {promo.ctaLabel ?? "See more"}
          <span aria-hidden="true"> ›</span>
        </Link>
      </div>
      <div className={styles["inner"]}>{children}</div>
    </div>
  );
}
