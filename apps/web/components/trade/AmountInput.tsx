import { type AmountInputError, parseAmountInput } from "@upb/core/amount-input";
import styles from "./AmountInput.module.css";

/** Why the typed amount cannot be used, or null when it can (or nothing is typed yet). */
export function amountProblem(text: string, decimals: number | null): string | null {
  if (decimals === null || text.trim() === "") return null;
  const parsed = parseAmountInput(text, decimals);
  if (parsed.ok) return parsed.raw === 0n ? "Enter more than zero" : null;
  return problemLine(parsed.reason, decimals);
}

function problemLine(reason: AmountInputError, decimals: number): string {
  switch (reason) {
    case "empty":
      return "Enter an amount";
    case "invalid":
      return "Not a number";
    case "too_many_decimals":
      return `At most ${decimals} decimals`;
    case "too_large":
      return "Too large";
  }
}

/** Keeps only what can be part of an amount while typing: digits, one point and commas. */
export function cleanAmountText(text: string): string {
  return text.replace(/[^\d.,]/g, "").slice(0, 64);
}

export interface AmountInputProps {
  label: string;
  value: string;
  /** The sell token's decimals; null before a token is chosen. */
  decimals: number | null;
  disabled?: boolean;
  onChange: (text: string) => void;
}

/** The sell amount as text; parsed to a raw amount by parseAmountInput, never a float. */
export function AmountInput({
  label,
  value,
  decimals,
  disabled = false,
  onChange,
}: AmountInputProps) {
  const problem = amountProblem(value, decimals);
  return (
    <input
      className={styles["input"]}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      placeholder="0"
      aria-label={label}
      aria-invalid={problem !== null}
      title={problem ?? undefined}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(cleanAmountText(event.target.value))}
    />
  );
}
