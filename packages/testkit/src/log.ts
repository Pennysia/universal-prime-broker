import type { EventName, LogFields, Logger, LogLevel } from "@upb/core/model/runtime";

export interface LogEntry {
  level: LogLevel;
  event: EventName;
  fields: LogFields;
}

export interface CapturedLog extends Logger {
  entries: LogEntry[];
  events(level?: LogLevel): EventName[];
  clear(): void;
}

/** A logger that records instead of printing, so test output stays silent. */
export function captureLog(): CapturedLog {
  const entries: LogEntry[] = [];
  const at =
    (level: LogLevel) =>
    (event: EventName, fields: LogFields = {}) => {
      entries.push({ level, event, fields });
    };
  return {
    debug: at("debug"),
    info: at("info"),
    warn: at("warn"),
    error: at("error"),
    entries,
    events: (level) =>
      entries.filter((e) => level === undefined || e.level === level).map((e) => e.event),
    clear: () => {
      entries.length = 0;
    },
  };
}
