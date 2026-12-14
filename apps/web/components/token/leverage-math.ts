/** Pure leverage math, decimal parsing, and venue-driven preset generation (zero float coercion). */

export const LEVERAGE_MIN = 1;

export function clampLeverage(value: number, max: number): number {
  const top = Math.max(LEVERAGE_MIN, Math.round(max * 100) / 100);
  const clamped = Math.max(LEVERAGE_MIN, Math.min(top, value));
  return Math.round(clamped * 100) / 100;
}

export function snapSliderLeverage(raw: number, top: number): number {
  if (raw <= 3) return clampLeverage(Math.round(raw * 4) / 4, top);
  if (raw <= 10) return clampLeverage(Math.round(raw * 2) / 2, top);
  return clampLeverage(Math.round(raw), top);
}

export function buildQuickSteps(top: number): number[] {
  const raw =
    top <= 10
      ? [1, 1.5, 2, 5, top]
      : top <= 25
        ? [1, 1.5, 2, 5, 10, top]
        : top <= 50
          ? [1, 2, 5, 10, 25, top]
          : [1, 2, 5, 10, 25, 50, 100, top];
  return [...new Set(raw.filter((n) => n >= LEVERAGE_MIN && n <= top))]
    .sort((a, b) => a - b)
    .slice(0, 7);
}
