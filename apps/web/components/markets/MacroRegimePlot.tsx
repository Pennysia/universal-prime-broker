"use client";

import { useCallback, useEffect, useRef } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./MacroRegime.module.css";
import type { InteractiveMacroPlot, MacroPlotPoint } from "./macro-regime-geometry";

const FG_TICKS = [100, 75, 50, 25, 0] as const;

export interface MacroRegimePlotProps {
  readonly plot: InteractiveMacroPlot;
  readonly showMcap: boolean;
  readonly showVol: boolean;
  readonly showFg: boolean;
  readonly hasFg: boolean;
  readonly activeIdx: number | null;
  readonly activePoint: MacroPlotPoint | null;
  readonly onResize: (w: number, h: number) => void;
  readonly onHoverIndex: (idx: number | null) => void;
}

/** Crisp 1:1 ResizeObserver-measured SVG plot with HTML/CSS axes and pointer/keyboard scrubbing. */
export function MacroRegimePlot({
  plot,
  showMcap,
  showVol,
  showFg,
  hasFg,
  activeIdx,
  activePoint,
  onResize,
  onHoverIndex,
}: MacroRegimePlotProps) {
  const plotRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = plotRef.current;
    if (el === null || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const [w, h] = [Math.round(r.width), Math.round(r.height)];
      if (w >= 240 && h >= 140) onResize(w, h);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onResize]);

  const updatePointer = useCallback(
    (clientX: number) => {
      const el = plotRef.current;
      if (el === null || plot.points.length === 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rel = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onHoverIndex(Math.round(rel * (plot.points.length - 1)));
    },
    [plot.points.length, onHoverIndex],
  );

  return (
    <div className={styles["chartFrame"]}>
      <div className={styles["chartBody"]}>
        {showMcap && plot.mcapTicks.length > 0 ? (
          <div className={styles["yAxisLeft"]} aria-hidden="true">
            {plot.mcapTicks.map((t) => (
              <span key={t.toFixed(2)}>{formatCompact(t)}</span>
            ))}
          </div>
        ) : null}

        <div ref={plotRef} className={styles["plotBox"]}>
          <svg
            className={styles["chartSvg"]}
            viewBox={`0 0 ${plot.width} ${plot.height}`}
            preserveAspectRatio="none"
            role="img"
            aria-label="Global Crypto Market Cap, Volume, and Fear and Greed Index"
            onPointerMove={(e) => updatePointer(e.clientX)}
            onPointerLeave={() => onHoverIndex(null)}
          >
            <defs>
              <linearGradient id="macro-mcap-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--chart-s1)" stopOpacity="0.22" />
                <stop offset="100%" stopColor="var(--chart-s1)" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {[0.25, 0.5, 0.75].map((ratio) => {
              const y = Math.round(10 + (plot.height - 18) * ratio) + 0.5;
              return (
                <line
                  key={ratio}
                  x1={0}
                  y1={y}
                  x2={plot.width}
                  y2={y}
                  className={styles["gridLine"]}
                />
              );
            })}

            {showVol && plot.volBars.length > 0
              ? plot.volBars.map((b) => (
                  <rect
                    key={b.index}
                    x={b.x}
                    y={b.y}
                    width={b.width}
                    height={b.height}
                    rx={1.5}
                    className={cx(
                      styles["volBar"],
                      activeIdx === b.index && styles["volBarActive"],
                    )}
                  />
                ))
              : null}

            {showMcap && plot.mcapAreaPath !== null ? (
              <path d={plot.mcapAreaPath} fill="url(#macro-mcap-grad)" />
            ) : null}
            {showMcap && plot.mcapLinePath !== null ? (
              <path d={plot.mcapLinePath} className={styles["mcapLine"]} />
            ) : null}
            {showFg && plot.fgLinePath !== null ? (
              <path d={plot.fgLinePath} className={styles["fgLine"]} />
            ) : null}

            {activePoint !== null ? (
              <g>
                {activeIdx !== null ? (
                  <line
                    x1={activePoint.x}
                    y1={4}
                    x2={activePoint.x}
                    y2={plot.height - 4}
                    className={styles["crosshair"]}
                  />
                ) : null}
                {showMcap && activePoint.mcapY !== null ? (
                  <>
                    <circle
                      cx={activePoint.x}
                      cy={activePoint.mcapY}
                      r={6}
                      className={styles["mcapHalo"]}
                    />
                    <circle
                      cx={activePoint.x}
                      cy={activePoint.mcapY}
                      r={3.2}
                      className={styles["mcapDot"]}
                    />
                  </>
                ) : null}
                {showFg && activePoint.fgY !== null ? (
                  <>
                    <circle
                      cx={activePoint.x}
                      cy={activePoint.fgY}
                      r={5.5}
                      className={styles["fgHalo"]}
                    />
                    <circle
                      cx={activePoint.x}
                      cy={activePoint.fgY}
                      r={3}
                      className={styles["fgDot"]}
                    />
                  </>
                ) : null}
              </g>
            ) : null}
          </svg>
        </div>

        {showFg && hasFg ? (
          <div className={styles["yAxisRight"]} aria-hidden="true">
            {FG_TICKS.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        ) : null}
      </div>

      {plot.xLabels.length > 0 ? (
        <div className={styles["xAxisRow"]} aria-hidden="true">
          {plot.xLabels.map((lbl) => (
            <span key={lbl}>{lbl}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
