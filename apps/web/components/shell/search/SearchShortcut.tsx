"use client";

import { useEffect } from "react";
import styles from "./Search.module.css";

function isTypingTarget(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** True for Cmd+K (macOS) or Ctrl+K (other platforms) without Alt/Shift. */
export function isCommandK(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): boolean {
  return (
    event.key.toLowerCase() === "k" &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey
  );
}

export interface SearchShortcutProps {
  readonly inputId: string;
  readonly onActivate?: () => void;
}

/**
 * Keyboard shortcut badge (`/`) and global listener focusing the search input on `/` (outside
 * text fields) or `Cmd/Ctrl+K`.
 */
export function SearchShortcut({ inputId, onActivate }: SearchShortcutProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const input = document.getElementById(inputId);
      if (!(input instanceof HTMLInputElement)) return;

      if (isCommandK(event)) {
        event.preventDefault();
        if (document.activeElement === input) {
          input.blur();
        } else {
          input.focus();
          input.select();
          onActivate?.();
        }
        return;
      }

      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(document.activeElement)) return;
      event.preventDefault();
      input.focus();
      input.select();
      onActivate?.();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [inputId, onActivate]);

  return (
    <span
      className={styles["shortcut"]}
      aria-hidden="true"
      title="Press / to search"
      onMouseDown={(event) => {
        event.preventDefault();
        const input = document.getElementById(inputId);
        if (input instanceof HTMLInputElement) {
          input.focus();
          input.select();
          onActivate?.();
        }
      }}
    >
      <kbd className={styles["kbd"]}>/</kbd>
    </span>
  );
}
