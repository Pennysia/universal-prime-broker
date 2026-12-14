"use client";

import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import styles from "./LanguageButton.module.css";

/** Compact desktop language indicator/menu positioned to the left of ThemeToggle. */
export function LanguageButton({ initialOpen = false }: { initialOpen?: boolean } = {}) {
  const { open, setOpen, toggle, ref, hoverProps } = usePopover({ hover: true });
  const shown = open || initialOpen;
  const presence = usePresence(shown);

  return (
    <div className={styles["anchor"]} ref={ref} {...hoverProps}>
      <button
        type="button"
        className={styles["button"]}
        aria-label="Language: English"
        aria-haspopup="menu"
        aria-expanded={shown}
        title="Language: English"
        onClick={toggle}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
        </svg>
        <span className={styles["code"]}>EN</span>
      </button>
      {presence.mounted ? (
        <div
          className={styles["menu"]}
          role="menu"
          aria-label="Language"
          data-dropdown="down"
          data-state={presence.state}
        >
          <button
            type="button"
            role="menuitemradio"
            aria-checked="true"
            className={cx(styles["option"], styles["optionActive"])}
            onClick={() => setOpen(false)}
          >
            <span>English</span>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 13l4 4L19 7" />
            </svg>
          </button>
        </div>
      ) : null}
    </div>
  );
}
