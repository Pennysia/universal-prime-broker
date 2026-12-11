"use client";

import type { UnixMs } from "@upb/core/model/amount";
import { useEffect, useState } from "react";
import styles from "./Countdown.module.css";

const RING_RADIUS = 5.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const DEFAULT_RING_SECONDS = 10;

/** Whole seconds left, rounded up; 0 once `until` has passed. */
export function secondsLeft(until: UnixMs, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

export interface CountdownProps {
  until: UnixMs;
  /** The first render's time (tests and the server); the browser then ticks on its own. */
  now?: number;
  expired?: string;
  /** Called once when the time runs out. */
  onExpire?: () => void;
}

/** "8 s" until `until` with a quiet SVG progress ring. Leaf component so parent rows do not re-render. */
export function Countdown({ until, now, expired = "Expired", onExpire }: CountdownProps) {
  const [current, setCurrent] = useState(() => now ?? Date.now());
  const left = secondsLeft(until, current);
  const done = left === 0;

  useEffect(() => {
    if (done) return;
    setCurrent(Date.now());
    const id = window.setInterval(() => setCurrent(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [done]);

  useEffect(() => {
    if (done) onExpire?.();
  }, [done, onExpire]);

  const frac = done ? 0 : Math.min(1, left / Math.max(DEFAULT_RING_SECONDS, left));
  return (
    <span className={styles["wrap"]}>
      {!done ? (
        <svg
          className={styles["ring"]}
          width="14"
          height="14"
          viewBox="0 0 14 14"
          aria-hidden="true"
        >
          <circle
            cx="7"
            cy="7"
            r={RING_RADIUS}
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth="1.75"
          />
          <circle
            cx="7"
            cy="7"
            r={RING_RADIUS}
            fill="none"
            stroke="var(--ink-2)"
            strokeWidth="1.75"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={RING_CIRCUMFERENCE * (1 - frac)}
            transform="rotate(-90 7 7)"
            strokeLinecap="round"
          />
        </svg>
      ) : null}
      <time
        className={done ? styles["expired"] : styles["left"]}
        dateTime={new Date(until).toISOString()}
      >
        {done ? expired : `${left} s`}
      </time>
    </span>
  );
}
