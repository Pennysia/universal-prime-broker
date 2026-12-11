"use client";

import { type KeyboardEvent, type ReactNode, useRef } from "react";
import { cx } from "../../../lib/ui/cx";
import {
  EdgeArrows,
  type EdgeArrowsProps,
  type EdgeScrollState,
  useEdgeArrows,
} from "./EdgeArrows";
import styles from "./Extras.module.css";

export { EdgeArrows, type EdgeArrowsProps, type EdgeScrollState, useEdgeArrows };

export interface CardRailProps {
  readonly id: string;
  readonly title: string;
  readonly lead?: string;
  readonly noun: string;
  readonly listLabel?: string;
  readonly foot?: ReactNode;
  readonly arrows?: "head" | "edges" | "foot";
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * Reusable horizontal scrolling card rail with edge fade masks, mouse drag-to-scroll,
 * left/right EdgeArrows buttons, and keyboard ArrowLeft/ArrowRight navigation.
 */
export function CardRail({
  id,
  title,
  lead,
  noun,
  listLabel,
  foot,
  arrows = "head",
  className,
  children,
}: CardRailProps) {
  const rowRef = useRef<HTMLUListElement>(null);
  const { more, step } = useEdgeArrows(rowRef);

  const onTrackKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    } else if (event.key === "Home") {
      event.preventDefault();
      rowRef.current?.scrollTo({ left: 0, behavior: "smooth" });
    } else if (event.key === "End" && rowRef.current) {
      event.preventDefault();
      rowRef.current.scrollTo({ left: rowRef.current.scrollWidth, behavior: "smooth" });
    }
  };

  return (
    <section className={cx(styles["railSection"], className)} aria-labelledby={id}>
      <div className={styles["railHead"]}>
        <h2 id={id} className={styles["railTitle"]}>
          {title}
          {lead ? <span className={styles["railLead"]}> {lead}</span> : null}
        </h2>
        {arrows === "head" ? <EdgeArrows more={more} step={step} noun={noun} /> : null}
      </div>

      <div className={styles["railViewport"]}>
        <ul
          ref={rowRef}
          className={styles["railTrack"]}
          aria-label={listLabel ?? `${title} horizontal list`}
          data-more-left={more.left ? "true" : undefined}
          data-more-right={more.right ? "true" : undefined}
          onKeyDown={onTrackKeyDown}
        >
          {children}
        </ul>
        {arrows === "edges" ? (
          <EdgeArrows more={more} step={step} noun={noun} placement="edges" />
        ) : null}
      </div>

      {arrows === "foot" ? (
        <EdgeArrows more={more} step={step} noun={noun} placement="foot" />
      ) : null}
      {foot ? <p className={styles["railFoot"]}>{foot}</p> : null}
    </section>
  );
}
