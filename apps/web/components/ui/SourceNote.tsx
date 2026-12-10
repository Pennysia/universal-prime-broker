import type { SourceRef } from "@upb/core/model/observed";
import type { ReferenceEvidence } from "@upb/core/model/report";
import { evidenceParts, sourceLine, sourceNoteText } from "../../lib/ui/source-note";
import styles from "./Figure.module.css";

export interface SourceNoteProps {
  source: SourceRef;
  evidence?: ReferenceEvidence | null;
}

/** Where a number came from and, for a reference, how it was found. */
export function SourceNote({ source, evidence = null }: SourceNoteProps) {
  return (
    <div className={styles["note"]} title={sourceNoteText(source, evidence)}>
      <ul className={styles["parts"]}>
        <li>{sourceLine(source)}</li>
        {evidence === null
          ? null
          : evidenceParts(evidence).map((part) => <li key={part}>{part}</li>)}
      </ul>
    </div>
  );
}
