"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./CellHoverPopover.module.css";

export interface CellHoverPopoverProps {
  /** Link target when clicking the metric value itself. */
  readonly href: string;
  /** Accessible label for the floating detail card. */
  readonly label: string;
  /** Horizontal alignment of the popover relative to the cell. */
  readonly align?: "left" | "center" | "right";
  /** Wider card layout (e.g. for categorized provider logos). */
  readonly wide?: boolean;
  /** The visible metric value in the table cell. */
  readonly children: ReactNode;
  /** Lazy renderer invoked only while the popover is open so closed rows render zero extra DOM. */
  readonly renderContent: () => ReactNode;
}

const OPEN_DELAY_MS = 110;
const CLOSE_DELAY_MS = 170;

/**
 * Interactive hover popover for token table cells:
 * - Clicking the cell value navigates cleanly to the token page (`href`).
 * - Hovering opens a floating breakdown card with a safe hover bridge so the user
 *   can move the pointer inside to copy addresses, inspect ranges, or click links.
 * - Automatically flips above the row when near the bottom of the viewport.
 */
export function CellHoverPopover({
  href,
  label,
  align = "right",
  wide = false,
  children,
  renderContent,
}: CellHoverPopoverProps) {
  const [open, setOpen] = useState(false);
  const [flipUp, setFlipUp] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (openTimer.current !== null) window.clearTimeout(openTimer.current);
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const scheduleOpen = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    if (open) return;
    if (openTimer.current !== null) return;
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null;
      const rect = wrapRef.current?.getBoundingClientRect();
      if (rect && typeof window !== "undefined") {
        setFlipUp(window.innerHeight - rect.bottom < 270);
      }
      setOpen(true);
    }, OPEN_DELAY_MS);
  };

  const scheduleClose = () => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    if (!open) return;
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, CLOSE_DELAY_MS);
  };

  const alignClass =
    align === "left"
      ? styles["alignLeft"]
      : align === "center"
        ? styles["alignCenter"]
        : styles["alignRight"];

  return (
    <span
      ref={wrapRef}
      className={cx(styles["wrap"], open && styles["wrapOpen"])}
      onPointerEnter={scheduleOpen}
      onPointerLeave={scheduleClose}
    >
      <Link href={href} className={styles["trigger"]} prefetch={false}>
        {children}
      </Link>
      {open ? (
        <div
          className={cx(
            styles["popover"],
            alignClass,
            flipUp ? styles["flipUp"] : styles["flipDown"],
            wide && styles["wide"],
          )}
          role="dialog"
          aria-label={label}
        >
          {renderContent()}
        </div>
      ) : null}
    </span>
  );
}
