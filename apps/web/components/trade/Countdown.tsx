"use client";

import type { UnixMs } from "@upb/core/model/amount";
import { useEffect, useState } from "react";
import styles from "./Countdown.module.css";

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

/** "8 s" until `until`. A leaf with its own 1 s interval, so nothing above it re-renders. */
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

  return (
    <time
      className={done ? styles["expired"] : styles["left"]}
      dateTime={new Date(until).toISOString()}
    >
      {done ? expired : `${left} s`}
    </time>
  );
}
