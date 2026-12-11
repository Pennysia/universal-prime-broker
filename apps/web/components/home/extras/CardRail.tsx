"use client";

import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { cx } from "../../../lib/ui/cx";
import styles from "./Extras.module.css";

export interface EdgeScrollState {
  readonly left: boolean;
  readonly right: boolean;
}

/** Tracks horizontal scroll overflow on a rail container and provides smooth step scrolling. */
export function useEdgeArrows(rowRef: RefObject<HTMLElement | null>) {
  const [more, setMore] = useState<EdgeScrollState>({ left: false, right: false });

  const measure = useCallback(() => {
    const el = rowRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    const next: EdgeScrollState = {
      left: el.scrollLeft > 1,
      right: el.scrollLeft < maxScroll - 1,
    };
    setMore((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, [rowRef]);

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    const mo =
      typeof MutationObserver === "undefined" ? null : new MutationObserver(() => measure());
    mo?.observe(el, { childList: true, subtree: true });
    return () => {
      mo?.disconnect();
      ro?.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, [rowRef, measure]);

  const step = useCallback(
    (direction: -1 | 1) => {
      const el = rowRef.current;
      if (!el) return;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      const distance = Math.max(240, Math.round(el.clientWidth * 0.75));
      el.scrollBy({
        left: direction * distance,
        behavior: reduced ? "auto" : "smooth",
      });
    },
    [rowRef],
  );

  return { more, step, measure };
}

export interface EdgeArrowsProps {
  readonly more: EdgeScrollState;
  readonly step: (direction: -1 | 1) => void;
  readonly noun: string;
  readonly placement?: "head" | "edges";
}

/** Accessible previous/next scroll buttons for a horizontal card rail. */
export function EdgeArrows({ more, step, noun, placement = "head" }: EdgeArrowsProps) {
  const sides = ["left", "right"] as const;

  if (placement === "edges") {
    return (
      <>
        {sides.map((side) => (
          <button
            key={side}
            type="button"
            className={cx(
              styles["railArrowBtn"],
              styles["edgeArrow"],
              side === "left" ? styles["edgeArrowLeft"] : styles["edgeArrowRight"],
            )}
            aria-label={side === "left" ? `Previous ${noun}` : `Next ${noun}`}
            disabled={!more[side]}
            onClick={() => step(side === "left" ? -1 : 1)}
          >
            <ChevronIcon side={side} />
          </button>
        ))}
      </>
    );
  }

  return (
    <div className={styles["railArrows"]}>
      {sides.map((side) => (
        <button
          key={side}
          type="button"
          className={styles["railArrowBtn"]}
          aria-label={side === "left" ? `Previous ${noun}` : `Next ${noun}`}
          disabled={!more[side]}
          onClick={() => step(side === "left" ? -1 : 1)}
        >
          <ChevronIcon side={side} />
        </button>
      ))}
    </div>
  );
}

function ChevronIcon({ side }: { readonly side: "left" | "right" }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={side === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}

export interface CardRailProps {
  readonly id: string;
  readonly title: string;
  readonly lead?: string;
  readonly noun: string;
  readonly foot?: ReactNode;
  readonly arrows?: "head" | "edges";
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * Reusable horizontal scrolling card rail with left/right EdgeArrows buttons and ArrowLeft /
 * ArrowRight keyboard support.
 */
export function CardRail({
  id,
  title,
  lead,
  noun,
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
          aria-label={`${title} horizontal list`}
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

      {foot ? <p className={styles["railFoot"]}>{foot}</p> : null}
    </section>
  );
}
