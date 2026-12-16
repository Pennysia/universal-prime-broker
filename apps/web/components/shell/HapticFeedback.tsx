"use client";

import { useEffect, useId, useRef } from "react";
import {
  classifyHapticTarget,
  type HapticStyle,
  registerIosSwitchHaptic,
  triggerHaptic,
} from "../../lib/ui/haptics";
import styles from "./HapticFeedback.module.css";

const TAP_SLOP_PX = 10;
const TOUCH_DEDUP_MS = 350;

const IOS_EXTRA_PULSES_MS: Readonly<Record<HapticStyle, readonly number[]>> = {
  light: [],
  selection: [],
  medium: [45],
  success: [75],
  error: [65, 130],
};

/**
 * Mounts an unclipped, natively-sized iOS WebKit `<input type="checkbox" switch>` with a sibling
 * `<label>` and fires haptics synchronously on touch taps (Android Vibration API + iOS Taptic Engine).
 */
export function HapticFeedback() {
  const rawId = useId();
  const switchId = `upb-ios-haptic-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const labelRef = useRef<HTMLLabelElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const hydratedInput = inputRef.current;
    if (hydratedInput !== null && typeof document !== "undefined") {
      // Construct a fresh <input type="checkbox" switch> before DOM insertion so WebKit
      // initializes the native SwitchInputType / RenderThemeIOS Taptic Engine path immediately.
      const nativeSwitch = document.createElement("input");
      nativeSwitch.id = switchId;
      nativeSwitch.type = "checkbox";
      nativeSwitch.setAttribute("switch", "");
      nativeSwitch.tabIndex = -1;
      nativeSwitch.setAttribute("aria-hidden", "true");
      nativeSwitch.setAttribute("data-haptic", "none");
      nativeSwitch.className = styles["input"] ?? "";
      hydratedInput.replaceWith(nativeSwitch);
      inputRef.current = nativeSwitch;
    }

    const timers = new Set<number>();
    const clearTimers = () => {
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
    };

    const pulseLabel = () => {
      labelRef.current?.click();
    };

    registerIosSwitchHaptic((kind) => {
      clearTimers();
      pulseLabel();
      for (const delayMs of IOS_EXTRA_PULSES_MS[kind]) {
        const id = window.setTimeout(() => {
          timers.delete(id);
          pulseLabel();
        }, delayMs);
        timers.add(id);
      }
    });

    let lastPointerType = "mouse";
    let touchStartX = 0;
    let touchStartY = 0;
    let touchTarget: Element | null = null;
    let lastTouchFiredAt = 0;

    const onPointerDown = (event: PointerEvent) => {
      lastPointerType = event.pointerType || "touch";
    };

    const onTouchStart = (event: TouchEvent) => {
      lastPointerType = "touch";
      if (event.touches.length !== 1) {
        touchTarget = null;
        return;
      }
      const touch = event.touches[0];
      if (touch === undefined) return;
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      touchTarget = event.target instanceof Element ? event.target : null;
    };

    const onTouchCancel = () => {
      touchTarget = null;
    };

    const onTouchEnd = (event: TouchEvent) => {
      const target = touchTarget;
      touchTarget = null;
      if (!event.isTrusted || target === null) return;
      // Only fire Vibration API on touchend; never fire the iOS hidden <label>.click() during
      // touchend capture, which can cancel the pending native click on tapped navigation links.
      if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
      const touch = event.changedTouches[0];
      if (touch !== undefined) {
        const dx = Math.abs(touch.clientX - touchStartX);
        const dy = Math.abs(touch.clientY - touchStartY);
        if (dx > TAP_SLOP_PX || dy > TAP_SLOP_PX) return;
      }
      const kind = classifyHapticTarget(target);
      if (kind !== null && triggerHaptic(kind)) {
        lastTouchFiredAt = Date.now();
      }
    };

    const onClick = (event: MouseEvent) => {
      if (!event.isTrusted || lastPointerType === "mouse") return;
      if (Date.now() - lastTouchFiredAt < TOUCH_DEDUP_MS) return;
      if (!(event.target instanceof Element)) return;
      const kind = classifyHapticTarget(event.target);
      if (kind !== null) triggerHaptic(kind);
    };

    document.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
    document.addEventListener("touchcancel", onTouchCancel, { capture: true, passive: true });
    document.addEventListener("touchend", onTouchEnd, { capture: true, passive: true });
    // Bubble phase guarantees React/Next <Link> click handlers run before iOS <label>.click().
    document.addEventListener("click", onClick);
    return () => {
      clearTimers();
      registerIosSwitchHaptic(null);
      document.removeEventListener("pointerdown", onPointerDown, { capture: true });
      document.removeEventListener("touchstart", onTouchStart, { capture: true });
      document.removeEventListener("touchcancel", onTouchCancel, { capture: true });
      document.removeEventListener("touchend", onTouchEnd, { capture: true });
      document.removeEventListener("click", onClick);
    };
  }, [switchId]);

  return (
    <span className={styles["host"]} aria-hidden="true" data-haptic="none">
      <input
        ref={inputRef}
        id={switchId}
        type="checkbox"
        tabIndex={-1}
        aria-hidden="true"
        className={styles["input"]}
        data-haptic="none"
      />
      <label
        ref={labelRef}
        htmlFor={switchId}
        className={styles["label"]}
        aria-hidden="true"
        data-haptic="none"
      >
        Haptic
      </label>
    </span>
  );
}
