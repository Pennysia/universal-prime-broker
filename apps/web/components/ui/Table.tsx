import type { ReactNode } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Table.module.css";

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Right-aligned with tabular numerals. */
  numeric?: boolean;
}

export type RowTone = "muted" | "selected";

export interface TableProps<T> {
  /** The accessible name of the table. */
  label: string;
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  rowTone?: (row: T) => RowTone | null;
  /** One line shown in place of the rows when there are none. */
  empty?: ReactNode;
}

/** A column-driven table; number columns are right-aligned. */
export function Table<T>({ label, columns, rows, rowKey, rowTone, empty }: TableProps<T>) {
  return (
    <div className={styles["wrap"]}>
      <table className={styles["table"]} aria-label={label}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                className={cx(styles["th"], column.numeric && styles["numeric"])}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && empty !== undefined ? (
            <tr>
              <td className={cx(styles["td"], styles["empty"])} colSpan={columns.length}>
                {empty}
              </td>
            </tr>
          ) : null}
          {rows.map((row) => {
            const tone = rowTone?.(row) ?? null;
            return (
              <tr key={rowKey(row)} className={tone === null ? undefined : styles[tone]}>
                {columns.map((column) => (
                  <td
                    key={column.id}
                    className={cx(styles["td"], column.numeric && styles["numeric"])}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
