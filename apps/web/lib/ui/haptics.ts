/**
 * Cross-platform tactile haptic feedback engine:
 * - Android / Chromium: uses `navigator.vibrate(pattern)`.
 * - iOS 17.4+ / 18+ Safari: triggers the native Taptic Engine via a visually-hidden
 *   `<input type="checkbox" switch>` label click registered by `<HapticFeedback />`.
 * - Honors `prefers-reduced-motion: reduce`, enforces a short cooldown, and fails silently
 *   in SSR, desktop browsers, or restricted environments.
 */

export type HapticStyle = "light" | "medium" | "selection" | "success" | "error";

export const HAPTIC_COOLDOWN_MS = 24;

export const HAPTIC_PATTERNS: Readonly<Record<HapticStyle, number | readonly number[]>> = {
  light: 8,
  medium: 14,
  selection: 6,
  success: [10, 40, 14],
  error: [16, 36, 16, 36, 20],
};

const VALID_STYLES = new Set<string>(["light", "medium", "selection", "success", "error"]);

const INTERACTIVE_SELECTOR =
  'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="switch"], summary, [data-haptic]';

let iosSwitchTrigger: ((kind: HapticStyle) => void) | null = null;
let lastTriggerAt = -HAPTIC_COOLDOWN_MS;

/** Registers or clears the hidden iOS Safari `<input switch>` label trigger. */
export function registerIosSwitchHaptic(trigger: ((kind: HapticStyle) => void) | null): void {
  iosSwitchTrigger = trigger;
}

/** Resets cooldown and registered trigger (used in unit tests). */
export function resetHapticsForTest(): void {
  iosSwitchTrigger = null;
  lastTriggerAt = -HAPTIC_COOLDOWN_MS;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** Fires a subtle tactile pulse via Vibration API (Android) or iOS Safari native switch fallback. */
export function triggerHaptic(kind: HapticStyle = "light", nowMs = Date.now()): boolean {
  if (typeof window === "undefined") return false;
  if (prefersReducedMotion()) return false;
  if (nowMs - lastTriggerAt < HAPTIC_COOLDOWN_MS) return false;

  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      const pattern = HAPTIC_PATTERNS[kind];
      const payload: VibratePattern = typeof pattern === "number" ? pattern : [...pattern];
      if (navigator.vibrate(payload) !== false) {
        lastTriggerAt = nowMs;
        return true;
      }
    } catch {
      // Fall through to iOS switch callback if vibration is blocked.
    }
  }

  if (iosSwitchTrigger !== null) {
    try {
      iosSwitchTrigger(kind);
      lastTriggerAt = nowMs;
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

/** Classifies a tapped DOM element into its tactile feedback intensity, or `null` to skip. */
export function classifyHapticTarget(target: Element | null): HapticStyle | null {
  if (target === null || typeof target.closest !== "function") return null;
  if (target.closest('[data-haptic="none"]') !== null) return null;

  const el = target.closest(INTERACTIVE_SELECTOR);
  if (el === null) return null;
  if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return null;

  const explicit = el.getAttribute("data-haptic");
  if (explicit === "none") return null;
  if (explicit !== null && VALID_STYLES.has(explicit)) return explicit as HapticStyle;

  const role = el.getAttribute("role");
  if (
    role === "tab" ||
    role === "switch" ||
    role === "menuitemcheckbox" ||
    el.hasAttribute("aria-pressed")
  ) {
    return "selection";
  }

  if (
    el.tagName.toUpperCase() === "BUTTON" &&
    el.getAttribute("type")?.toLowerCase() === "submit"
  ) {
    return "medium";
  }

  return "light";
}
