"use client";

import { type RefObject, useEffect, useRef, useState } from "react";
import {
  DOT_PITCH_X,
  DOT_PITCH_Y,
  DOT_SCALE,
  DotSpark,
  type DotSparkProps,
  dotGridForBox,
} from "./DotSpark";

/**
 * Observes an HTML container's CSS layout width (`contentRect.width`, unaffected by `html zoom`
 * or parent CSS transforms) so SVG dot-matrix charts maintain identical physical pitch at any
 * viewport width.
 */
export function useMeasuredWidth(ref: RefObject<HTMLElement | null>, defaultWidth: number): number {
  const [width, setWidth] = useState(defaultWidth);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = (next: number) => {
      if (next <= 0) return;
      const rounded = Math.round(next);
      setWidth((prev) => (Math.abs(prev - rounded) < 4 ? prev : rounded));
    };
    if (el.clientWidth > 0) apply(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr) apply(cr.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}

export interface ResponsiveDotSparkProps extends Omit<DotSparkProps, "grid" | "svgRef"> {
  /** Expected desktop CSS width for SSR before ResizeObserver hydrates. */
  readonly defaultWidth: number;
  /** Expected desktop CSS height for SSR before ResizeObserver hydrates. */
  readonly defaultHeight: number;
  /** Optional custom horizontal dot pitch (CSS px); defaults to canonical `DOT_PITCH_X`. */
  readonly pitchX?: number | undefined;
}

/**
 * Client-side DotSpark that observes its own CSS layout box via ResizeObserver and derives
 * `cols`/`rows` from its live CSS size, matching desktop TokenCard dot density at every width.
 */
export function ResponsiveDotSpark({
  defaultWidth,
  defaultHeight,
  pitchX,
  ...props
}: ResponsiveDotSparkProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState({ w: defaultWidth, h: defaultHeight });

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const apply = (wRaw: number, hRaw: number) => {
      if (wRaw <= 0 || hRaw <= 0) return;
      const w = Math.round(wRaw);
      const h = Math.round(hRaw);
      setBox((prev) => (Math.abs(prev.w - w) < 4 && Math.abs(prev.h - h) < 4 ? prev : { w, h }));
    };
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr) apply(cr.width, cr.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const grid =
    pitchX === undefined
      ? dotGridForBox(box.w, box.h)
      : {
          cols: Math.max(12, Math.round(box.w / (pitchX > 0 ? pitchX : DOT_PITCH_X))),
          rows: Math.max(6, Math.round(box.h / DOT_PITCH_Y)),
          scale: DOT_SCALE,
        };

  return <DotSpark {...props} svgRef={svgRef} grid={grid} />;
}
