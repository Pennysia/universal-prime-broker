"use client";

import type { Mint, TokenInfo } from "@upb/core/model/amount";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./TokenSelect.module.css";

export interface TokenSelectViewProps {
  /** The accessible name, e.g. "Sell token". */
  label: string;
  tokens: readonly TokenInfo[];
  value: TokenInfo | null;
  /** The other side's token: shown, not choosable. */
  other: Mint | null;
  open: boolean;
  disabled?: boolean;
  onToggle: () => void;
  onPick: (token: TokenInfo) => void;
}

/** A token button with its logo; open, the reviewed list with logos and names. */
export function TokenSelectView(props: TokenSelectViewProps) {
  const { label, tokens, value, other, open, disabled = false, onToggle, onPick } = props;
  const presence = usePresence(open);
  return (
    <div className={styles["anchor"]}>
      <button
        type="button"
        className={styles["trigger"]}
        aria-label={label}
        aria-expanded={open}
        disabled={disabled}
        onClick={onToggle}
      >
        {value === null ? (
          <span className={styles["placeholder"]}>Select</span>
        ) : (
          <>
            <TokenLogo url={value.logoUrl} mint={value.mint} symbol={value.symbol} size={22} />
            <span className={styles["symbol"]}>{value.symbol}</span>
          </>
        )}
      </button>
      {presence.mounted ? (
        <ul
          className={styles["list"]}
          aria-label={label}
          data-dropdown="down"
          data-state={presence.state}
        >
          {tokens.map((token) => (
            <li key={token.mint}>
              <button
                type="button"
                className={styles["option"]}
                aria-pressed={token.mint === value?.mint}
                disabled={token.mint === other}
                onClick={() => onPick(token)}
              >
                <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={24} />
                <span className={styles["symbol"]}>{token.symbol}</span>
                <span className={styles["name"]}>{token.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export type TokenSelectProps = Omit<TokenSelectViewProps, "open" | "onToggle">;

export function TokenSelect(props: TokenSelectProps) {
  const popover = usePopover();
  return (
    <div ref={popover.ref}>
      <TokenSelectView
        {...props}
        open={popover.open && props.disabled !== true}
        onToggle={popover.toggle}
        onPick={(token) => {
          popover.setOpen(false);
          props.onPick(token);
        }}
      />
    </div>
  );
}
