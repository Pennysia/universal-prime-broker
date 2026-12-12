"use client";

import { useEffect, useId, useRef } from "react";
import { classifyHapticTarget, registerIosSwitchHaptic, triggerHaptic } from "../../lib/ui/haptics";
import styles from "./HapticFeedback.module.css";

/**
 * Mounts one visually-hidden iOS Safari `<input type="checkbox" switch>` and listens globally for
 * touch/pen taps so interactive controls deliver subtle tactile feedback without inline styles.
 */
export function HapticFeedback() {
  const switchId = `upb-haptic-${useId()}`;
  const labelRef = useRef<HTMLLabelElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (input !== null) input.setAttribute("switch", "");

    registerIosSwitchHaptic(() => {
      labelRef.current?.click();
    });

    let lastPointerType = "mouse";
    const onPointerDown = (event: PointerEvent) => {
      lastPointerType = event.pointerType || "touch";
    };
    const onTouchStart = () => {
      lastPointerType = "touch";
    };
    const onClick = (event: MouseEvent) => {
      if (!event.isTrusted || lastPointerType === "mouse") return;
      if (!(event.target instanceof Element)) return;
      const kind = classifyHapticTarget(event.target);
      if (kind !== null) triggerHaptic(kind);
    };

    document.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
    document.addEventListener("click", onClick, { capture: true });
    return () => {
      registerIosSwitchHaptic(null);
      document.removeEventListener("pointerdown", onPointerDown, { capture: true });
      document.removeEventListener("touchstart", onTouchStart, { capture: true });
      document.removeEventListener("click", onClick, { capture: true });
    };
  }, []);

  return (
    <label ref={labelRef} htmlFor={switchId} className={styles["srOnly"]} data-haptic="none">
      <input
        ref={inputRef}
        id={switchId}
        type="checkbox"
        tabIndex={-1}
        aria-hidden="true"
        data-haptic="none"
      />
    </label>
  );
}
