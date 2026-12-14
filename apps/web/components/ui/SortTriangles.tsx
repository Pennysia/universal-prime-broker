import styles from "./SortTriangles.module.css";

export interface SortTrianglesProps {
  /** Active sort direction (`"asc"` or `"desc"`), or `null` when unsorted. */
  readonly dir: "asc" | "desc" | null;
}

/** Stacked up/down triangle sort indicator showing two-way sortable table headers. */
export function SortTriangles({ dir }: SortTrianglesProps) {
  return (
    <svg className={styles["icon"]} width="8" height="12" viewBox="0 0 8 12" aria-hidden="true">
      <path
        d="M4 1L7.2 4.6H0.8L4 1Z"
        className={dir === "asc" ? styles["active"] : styles["muted"]}
      />
      <path
        d="M4 11L0.8 7.4H7.2L4 11Z"
        className={dir === "desc" ? styles["active"] : styles["muted"]}
      />
    </svg>
  );
}
