import type { ReportView } from "@upb/core/model/report";
import { reportNotice } from "../../lib/report/states";
import styles from "./ReportNotice.module.css";

/** One line for an empty, partial or failed report; nothing otherwise. */
export function ReportNotice({ view }: { view: ReportView }) {
  const notice = reportNotice(view);
  if (notice === null) return null;
  return (
    <p className={styles[notice.tone]} role="status">
      {notice.line}
    </p>
  );
}
