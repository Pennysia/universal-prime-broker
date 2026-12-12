import type { EnrichedToken } from "../../lib/market/catalog";
import styles from "./HeroSpotlight.module.css";

const FLAGSHIP_SLOTS: readonly (readonly string[])[] = [
  ["SOL"],
  ["ETH"],
  ["CBBTC", "WBTC", "BTC"],
  ["HYPE", "JUP", "RAY"],
];

const SERIES_COLORS = [
  "var(--chart-s1)",
  "var(--chart-s2)",
  "var(--chart-s3)",
  "var(--chart-s4)",
] as const;

const DOT_CLASSES = [styles["dotS1"], styles["dotS2"], styles["dotS3"], styles["dotS4"]] as const;

const CHART_W = 520;
const CHART_H = 224;
const PAD_L = 4;
const PAD_R = 46;
const PAD_T = 14;
const PAD_B = 26;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;
const DAY_TICKS = ["7d ago", "5d", "3d", "1d", "Now"] as const;

export interface NormalizedSeries {
  readonly symbol: string;
  readonly color: string;
  readonly dotClass: string;
  readonly points: readonly number[];
  readonly lastPct: number;
}

function isValidSpark(spark: readonly number[] | null): spark is readonly number[] {
  if (spark === null || spark.length < 2) return false;
  const first = spark[0];
  return first !== undefined && Number.isFinite(first) && first > 0;
}

/** Selects up to 4 flagship tokens with valid 7d sparklines and normalizes to % return from start. */
export function buildSpotlightSeries(tokens: readonly EnrichedToken[]): NormalizedSeries[] {
  const bySym = new Map<string, EnrichedToken>();
  for (const t of tokens) bySym.set(t.symbol.toUpperCase(), t);

  const picked: EnrichedToken[] = [];
  const used = new Set<string>();

  for (const candidates of FLAGSHIP_SLOTS) {
    for (const sym of candidates) {
      const match = bySym.get(sym);
      if (match && !used.has(match.mint) && isValidSpark(match.sparkline7d)) {
        picked.push(match);
        used.add(match.mint);
        break;
      }
    }
  }

  if (picked.length < 4) {
    const rest = tokens
      .filter((t) => t.category !== "stable" && !used.has(t.mint) && isValidSpark(t.sparkline7d))
      .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0));
    for (const t of rest) {
      if (picked.length >= 4) break;
      picked.push(t);
    }
  }

  return picked.map((t, idx) => {
    const raw = t.sparkline7d ?? [];
    const base = raw[0] ?? 1;
    const points = raw.map((v) => ((v - base) / base) * 100);
    return {
      symbol: t.symbol,
      color: SERIES_COLORS[idx] ?? "var(--chart-s1)",
      dotClass: DOT_CLASSES[idx] ?? "",
      points,
      lastPct: points.at(-1) ?? 0,
    };
  });
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function fmtAxisPct(n: number): string {
  const rounded = Math.round(n);
  if (rounded === 0) return "0%";
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

function fmtLegendPct(n: number): string {
  if (Math.round(n * 10) === 0) return "0.0%";
  return `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

/** Pure-SVG 7-day normalized % return multi-line chart for flagship assets. */
export function HeroSpotlightChart({ tokens }: { readonly tokens: readonly EnrichedToken[] }) {
  const series = buildSpotlightSeries(tokens);

  if (series.length < 2) {
    return (
      <div className={styles["chartEmpty"]}>
        <span className={styles["chartEmptyText"]}>
          7-day flagship return comparison loads with live market data —
        </span>
      </div>
    );
  }

  let lo = 0;
  let hi = 0;
  for (const s of series) {
    for (const v of s.points) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  const pad = Math.max(2, (hi - lo) * 0.14);
  const [minVal, maxVal] = [lo - pad, hi + pad];
  const span = maxVal - minVal || 1;
  const yOf = (v: number) => round1(PAD_T + (1 - (v - minVal) / span) * PLOT_H);
  const gridTicks = Array.from({ length: 5 }, (_, i) => maxVal - (span * i) / 4);
  const paths = series.map((s) => {
    const coords = s.points.map((v, i) => ({
      x: round1(PAD_L + (i / Math.max(1, s.points.length - 1)) * PLOT_W),
      y: yOf(v),
    }));
    const d = coords.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x} ${pt.y}`).join(" ");
    return { ...s, d, end: coords.at(-1) ?? { x: PAD_L, y: PAD_T } };
  });

  const summary = series.map((s) => `${s.symbol} ${fmtLegendPct(s.lastPct)}`).join(", ");

  return (
    <div className={styles["chartBox"]}>
      <ul className={styles["chartLegend"]} aria-label="7-day return series">
        {series.map((s) => (
          <li key={s.symbol} className={styles["legendItem"]}>
            <span className={`${styles["legendDot"]} ${s.dotClass}`} aria-hidden="true" />
            <span className={styles["legendSym"]}>{s.symbol}</span>
            <span className={styles["legendVal"]}>{fmtLegendPct(s.lastPct)}</span>
          </li>
        ))}
      </ul>

      <svg
        className={styles["chartSvg"]}
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        role="img"
        aria-label={`7-day normalized return comparison: ${summary}`}
      >
        {gridTicks.map((val, idx) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed 5-line axis grid slots.
          <g key={idx}>
            <line
              x1={PAD_L}
              y1={yOf(val)}
              x2={PAD_L + PLOT_W}
              y2={yOf(val)}
              stroke="var(--border)"
              strokeWidth="1"
              strokeDasharray="2 4"
            />
            <text
              x={CHART_W - 2}
              y={yOf(val) + 4}
              textAnchor="end"
              fill="var(--chart-axis)"
              fontSize="11"
            >
              {fmtAxisPct(val)}
            </text>
          </g>
        ))}

        {paths.map((s) => (
          <g key={s.symbol}>
            <path
              d={s.d}
              fill="none"
              stroke={s.color}
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx={s.end.x} cy={s.end.y} r="6" fill={s.color} fillOpacity="0.22" />
            <circle cx={s.end.x} cy={s.end.y} r="3" fill={s.color} />
          </g>
        ))}

        {DAY_TICKS.map((label, idx) => {
          const x = round1(PAD_L + (idx / (DAY_TICKS.length - 1)) * PLOT_W);
          const anchor = idx === 0 ? "start" : idx === DAY_TICKS.length - 1 ? "end" : "middle";
          return (
            <text
              key={label}
              x={x}
              y={CHART_H - 6}
              textAnchor={anchor}
              fill="var(--chart-axis)"
              fontSize="11"
            >
              {label}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
