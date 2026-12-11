/**
 * Pure-SVG horizontal dot meter: displays breadth marks (`up` / `down` / `flat`), a split
 * percentage bar, or a filled dot count using design-token SVG attributes.
 */

export type DotMark = "up" | "down" | "flat";

export interface DotMeterProps {
  readonly count: number;
  readonly filled?: number;
  readonly tone?: "up" | "down" | "neutral";
  /** 0..100: share of dots colored green, with the remainder red. */
  readonly split?: number;
  /** Explicit per-dot state overriding `split` and `filled`. */
  readonly marks?: readonly DotMark[];
  readonly label: string;
  readonly className?: string;
}

const PITCH = 7;

export function DotMeter({
  count,
  filled = 0,
  tone = "up",
  split,
  marks,
  label,
  className,
}: DotMeterProps) {
  const safeCount = Math.max(0, Math.floor(count));
  const on = split === undefined ? Math.max(0, Math.min(safeCount, Math.round(filled))) : 0;
  const green =
    split === undefined ? 0 : Math.round((Math.max(0, Math.min(100, split)) / 100) * safeCount);
  const toneColor =
    tone === "up" ? "var(--chart-up)" : tone === "down" ? "var(--chart-down)" : "var(--ink-2)";
  const width = safeCount * PITCH;

  return (
    <svg
      className={className}
      width={width}
      height={8}
      viewBox={`0 0 ${width} 8`}
      role="img"
      aria-label={label}
    >
      {Array.from({ length: safeCount }, (_, i) => {
        const mark = marks?.[i];
        const fill = mark
          ? mark === "up"
            ? "var(--chart-up)"
            : mark === "down"
              ? "var(--chart-down)"
              : "var(--border-strong)"
          : split !== undefined
            ? i < green
              ? "var(--chart-up)"
              : "var(--chart-down)"
            : i < on
              ? toneColor
              : "var(--border-strong)";

        return (
          <circle
            // Fixed horizontal dot slots.
            // biome-ignore lint/suspicious/noArrayIndexKey: dot slots never reorder.
            key={i}
            cx={i * PITCH + 3.5}
            cy={4}
            r={2.5}
            fill={fill}
          />
        );
      })}
    </svg>
  );
}
