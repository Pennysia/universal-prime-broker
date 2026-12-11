"use client";

import {
  Children,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./HeroCarousel.module.css";

const DRAG_SLOP = 5;
const DRAG_STEP = 0.15;
const AT_CLASSES = ["at0", "at1", "at2", "at3", "at4"] as const;
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export interface HeroCarouselProps {
  readonly labels: readonly string[];
  readonly start?: number;
  readonly children: ReactNode;
}

/** Centered snap-scrolling hero carousel with peeking neighbors, drag, and prev/next arrows. */
export function HeroCarousel({ labels, start, children }: HeroCarouselProps) {
  const slides = Children.toArray(children).slice(0, AT_CLASSES.length);
  const last = Math.max(0, slides.length - 1);
  const within = useCallback((i: number) => Math.max(0, Math.min(last, i)), [last]);
  const initial = within(start ?? Math.floor(slides.length / 2));

  const [at, setAt] = useState(initial);
  const [live, setLive] = useState(false);
  const [dragging, setDragging] = useState(false);
  const viewRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  const draggedRef = useRef(false);
  const atNowRef = useRef(at);
  atNowRef.current = at;

  const leftOf = useCallback((i: number) => {
    const v = viewRef.current;
    const s = trackRef.current?.children[i] as HTMLElement | undefined;
    if (!v || !s) return 0;
    return s.offsetLeft - (v.clientWidth - s.offsetWidth) / 2;
  }, []);

  const pitch = useCallback(() => {
    const kids = trackRef.current?.children;
    const a = kids?.[0] as HTMLElement | undefined;
    const b = kids?.[1] as HTMLElement | undefined;
    return Math.max(1, a && b ? b.offsetLeft - a.offsetLeft : (a?.offsetWidth ?? 1));
  }, []);

  const go = useCallback(
    (to: number) => {
      const i = within(to);
      setAt(i);
      const v = viewRef.current;
      if (!v) return;
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      v.scrollTo({ left: leftOf(i), behavior: calm ? "auto" : "smooth" });
    },
    [within, leftOf],
  );

  useIsoLayoutEffect(() => setLive(true), []);
  useIsoLayoutEffect(() => {
    if (live && viewRef.current) viewRef.current.scrollLeft = leftOf(atNowRef.current);
  }, [live, leftOf]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v || !live) return;
    const onScroll = () => {
      setAt(within(Math.round((v.scrollLeft - leftOf(0)) / pitch())));
    };
    v.addEventListener("scroll", onScroll, { passive: true });
    return () => v.removeEventListener("scroll", onScroll);
  }, [live, pitch, leftOf, within]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v || !live || typeof ResizeObserver === "undefined") return;
    let width = v.clientWidth;
    const ro = new ResizeObserver(() => {
      if (v.clientWidth === width) return;
      width = v.clientWidth;
      v.scrollLeft = leftOf(atNowRef.current);
    });
    ro.observe(v);
    return () => ro.disconnect();
  }, [live, leftOf]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    const noNativeDrag = (e: Event) => e.preventDefault();
    const swallowClick = (e: Event) => {
      if (!draggedRef.current) return;
      draggedRef.current = false;
      e.preventDefault();
      e.stopPropagation();
    };
    v.addEventListener("dragstart", noNativeDrag);
    v.addEventListener("click", swallowClick, true);
    return () => {
      v.removeEventListener("dragstart", noNativeDrag);
      v.removeEventListener("click", swallowClick, true);
    };
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    draggedRef.current = false;
    if (e.pointerType !== "mouse" || e.button !== 0 || !viewRef.current) return;
    dragRef.current = { x: e.clientX, left: viewRef.current.scrollLeft, moved: false };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const v = viewRef.current;
    if (!d || !v) return;
    const dx = e.clientX - d.x;
    if (!d.moved) {
      if (Math.abs(dx) < DRAG_SLOP) return;
      d.moved = true;
      setDragging(true);
      v.setPointerCapture?.(e.pointerId);
    }
    v.scrollLeft = d.left - dx;
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d?.moved || !viewRef.current) return;
    viewRef.current.releasePointerCapture?.(e.pointerId);
    draggedRef.current = true;
    setDragging(false);
    const moved = (d.left - viewRef.current.scrollLeft) / pitch();
    const from = Math.round((d.left - leftOf(0)) / pitch());
    const step =
      Math.abs(moved) < DRAG_STEP ? 0 : moved < 0 ? Math.ceil(-moved) : -Math.ceil(moved);
    go(from + step);
  };

  const initialClass = styles[AT_CLASSES[initial] ?? "at0"];

  return (
    <section
      className={styles["carousel"]}
      aria-roledescription="carousel"
      aria-label="Market highlights"
    >
      <button
        type="button"
        className={cx(styles["nav"], styles["navLeft"])}
        aria-label={`Show ${labels[at - 1] ?? "previous"}`}
        disabled={at === 0}
        onClick={() => go(at - 1)}
      >
        <Chevron dir="left" />
      </button>

      <div
        ref={viewRef}
        className={cx(styles["viewport"], live && styles["live"], dragging && styles["dragging"])}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div ref={trackRef} className={cx(styles["track"], !live && initialClass)}>
          {slides.map((slide, i) => (
            <section
              // Slides have a fixed canonical order.
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed slide slots.
              key={i}
              className={styles["slide"]}
              aria-roledescription="slide"
              aria-label={labels[i] ?? `Slide ${i + 1}`}
              onFocusCapture={() => {
                if (i !== at) go(i);
              }}
            >
              {slide}
            </section>
          ))}
        </div>
      </div>

      <button
        type="button"
        className={cx(styles["nav"], styles["navRight"])}
        aria-label={`Show ${labels[at + 1] ?? "next"}`}
        disabled={at === last}
        onClick={() => go(at + 1)}
      >
        <Chevron dir="right" />
      </button>

      <div className={styles["dots"]} role="tablist" aria-label="Highlight slides">
        {labels.slice(0, slides.length).map((label, i) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={i === at}
            aria-label={`Show ${label}`}
            className={cx(styles["dot"], i === at && styles["dotActive"])}
            onClick={() => go(i)}
          />
        ))}
      </div>
    </section>
  );
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={dir === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}
