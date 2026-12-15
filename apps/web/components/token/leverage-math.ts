/** Pure leverage math, draft sanitization, and sliding ruler geometry for the leverage wheel. */
import { parsePositiveDecimal } from "./provider-groups";

export const LEVERAGE_MIN = 1;
export const WHEEL_W = 220;
export const WHEEL_H = 60;
export const WHEEL_CX = WHEEL_W / 2;
export const PX_PER_STEP = 11;
export const DRAG_GAIN = 1.2;
export const SCROLL_GAIN = 0.4;
export const COAST_FRICTION = 0.93;
export const ROLL_DURATION_MS = 420;
const GHOST_RUN = 12;

export const easeOutCubic = (k: number): number => 1 - (1 - k) ** 3;
export const isMajorMark = (t: number): boolean => t === LEVERAGE_MIN || t % 5 === 0;

/** Clamps leverage into whole integer steps between `1x` and `floor(max)`. */
export function clampLeverage(value: number, max: number): number {
  const top = Math.max(LEVERAGE_MIN, Math.floor(max));
  if (!Number.isFinite(value)) return LEVERAGE_MIN;
  return Math.round(Math.min(top, Math.max(LEVERAGE_MIN, value)));
}

/** Keeps digits only, drops leading zeros, and clamps typed input to `max`. Empty while typing. */
export function sanitizeLeverageDraft(text: string, max: number): string {
  const top = Math.max(LEVERAGE_MIN, Math.floor(max));
  const maxDigits = Math.max(2, String(top).length);
  const digits = text.replace(/\D/g, "").replace(/^0+/, "").slice(0, maxDigits);
  if (digits === "") return "";
  const parsed = parsePositiveDecimal(digits);
  if (parsed === null) return "";
  return String(Math.min(top, Math.round(parsed)));
}

export interface WheelRuler {
  readonly ticks: readonly number[];
  readonly marks: readonly number[];
  readonly ghosts: readonly number[];
}

export const KEY_STEP_DELTAS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowUp: 1,
  ArrowLeft: -1,
  ArrowDown: -1,
  PageUp: 5,
  PageDown: -5,
};

export interface DragSample {
  readonly t: number;
  readonly p: number;
}

/** Computes release velocity (steps/ms) from the trailing drag samples. */
export function computeDragVelocity(trail: readonly DragSample[]): number {
  const first = trail[0];
  const last = trail[trail.length - 1];
  const dt = first && last ? last.t - first.t : 0;
  return first && last && dt > 0 ? (last.p - first.p) / dt : 0;
}

/** Builds visible integer ticks, major `Nx` marks, and faded ghost ticks beyond both ends. */
export function buildWheelRuler(max: number): WheelRuler {
  const top = Math.max(LEVERAGE_MIN, Math.floor(max));
  const ticks = Array.from({ length: top - LEVERAGE_MIN + 1 }, (_, i) => LEVERAGE_MIN + i);
  return {
    ticks,
    marks: ticks.filter((t) => isMajorMark(t) || t === top),
    ghosts: [
      ...Array.from({ length: GHOST_RUN }, (_, i) => LEVERAGE_MIN - GHOST_RUN + i),
      ...Array.from({ length: GHOST_RUN }, (_, i) => top + 1 + i),
    ],
  };
}
