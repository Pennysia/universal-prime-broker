import type { ReactNode } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Card.module.css";

export interface CardProps {
  /** A short label (≤ 3 words). */
  title?: ReactNode;
  /** Right-aligned content in the header: a badge, a link. */
  aside?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
}

/** A bordered surface with an optional header. */
export function Card({ title, aside, className, children }: CardProps) {
  const head = title !== undefined || aside !== undefined;
  return (
    <section className={cx(styles["card"], className)}>
      {head ? (
        <header className={styles["head"]}>
          {title !== undefined ? <h2 className={styles["title"]}>{title}</h2> : null}
          {aside !== undefined ? <div className={styles["aside"]}>{aside}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}
