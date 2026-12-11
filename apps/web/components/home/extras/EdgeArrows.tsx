"use client";

import { type RefObject, useCallback, useEffect, useState } from "react";
import { cx } from "../../../lib/ui/cx";
import styles from "./Extras.module.css";

const DRAG_SLOP = 5;
const GLIDE_FRICTION = 0.92;

export interface EdgeScrollState {
  readonly left: boolean;
  readonly right: boolean;
}

/**
 * Tracks horizontal scroll overflow on a rail container, adds mouse drag-to-scroll with
 * glide momentum, and provides smooth step scrolling.
 */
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
    const watchChildren = () => {
      for (const child of el.children) ro?.observe(child);
    };
    watchChildren();
    const mo =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            watchChildren();
            measure();
          });
    mo?.observe(el, { childList: true, subtree: true });
    return () => {
      mo?.disconnect();
      ro?.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, [rowRef, measure]);

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    let start: { x: number; left: number; id: number } | null = null;
    let moved = false;
    let swallow = false;
    let last: { x: number; t: number } | null = null;
    let speed = 0;
    let glide = 0;

    const stopGlide = () => {
      if (glide) cancelAnimationFrame(glide);
      glide = 0;
      delete el.dataset["gliding"];
    };
    const onDown = (e: PointerEvent) => {
      swallow = false;
      stopGlide();
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      if (el.scrollWidth <= el.clientWidth) return;
      start = { x: e.clientX, left: el.scrollLeft, id: e.pointerId };
      last = { x: e.clientX, t: e.timeStamp };
      speed = 0;
      moved = false;
    };
    const onMove = (e: PointerEvent) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      if (!moved) {
        if (Math.abs(dx) < DRAG_SLOP) return;
        moved = true;
        el.dataset["dragging"] = "";
        el.setPointerCapture?.(start.id);
      }
      el.scrollLeft = start.left - dx;
      if (last && e.timeStamp > last.t) {
        const velocity = (e.clientX - last.x) / (e.timeStamp - last.t);
        speed = 0.8 * velocity + 0.2 * speed;
      }
      last = { x: e.clientX, t: e.timeStamp };
    };
    const onUp = () => {
      if (!start) return;
      if (moved) {
        swallow = true;
        el.releasePointerCapture?.(start.id);
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
        let velocity = -speed * 16;
        if (!reduced && Math.abs(velocity) > 1) {
          el.dataset["gliding"] = "";
          const tick = () => {
            el.scrollLeft += velocity;
            velocity *= GLIDE_FRICTION;
            if (Math.abs(velocity) < 0.5) {
              stopGlide();
              return;
            }
            glide = requestAnimationFrame(tick);
          };
          glide = requestAnimationFrame(tick);
        }
        delete el.dataset["dragging"];
      }
      start = null;
      last = null;
    };
    const onClick = (e: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const noNativeDrag = (e: DragEvent) => e.preventDefault();

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("click", onClick, true);
    el.addEventListener("dragstart", noNativeDrag);
    return () => {
      stopGlide();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("click", onClick, true);
      el.removeEventListener("dragstart", noNativeDrag);
    };
  }, [rowRef]);

  const step = useCallback(
    (direction: -1 | 1) => {
      const el = rowRef.current;
      if (!el) return;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      const distance = Math.max(240, Math.round(el.clientWidth * 0.7));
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
  readonly placement?: "head" | "edges" | "foot";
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
    <div className={cx(styles["railArrows"], placement === "foot" && styles["railArrowsFoot"])}>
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
