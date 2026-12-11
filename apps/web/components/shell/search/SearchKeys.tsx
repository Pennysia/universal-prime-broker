"use client";

import { useEffect, useState } from "react";
import styles from "./Search.module.css";

/** Keyboard hints bar at the foot of the search dropdown (hidden on touch/mobile). */
export function SearchKeys() {
  const [mod, setMod] = useState("⌘");

  useEffect(() => {
    if (typeof navigator !== "undefined" && !/Mac|iPhone|iPad/.test(navigator.userAgent)) {
      setMod("Ctrl ");
    }
  }, []);

  return (
    <div className={styles["keys"]} aria-hidden="true">
      <span className={styles["keyHint"]}>
        <kbd className={styles["keyKbd"]}>↵</kbd> to search
      </span>
      <span className={styles["keyHint"]}>
        <kbd className={styles["keyKbd"]}>esc</kbd> to close
      </span>
      <span className={styles["keysEnd"]}>
        <kbd className={styles["keyKbd"]}>/</kbd> or{" "}
        <kbd className={styles["keyKbd"]}>{`${mod}K`}</kbd> to open
      </span>
    </div>
  );
}
