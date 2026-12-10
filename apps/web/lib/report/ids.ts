/** A report id as the server makes them: base64url, 16..64 characters. */
export function isReportId(text: string): boolean {
  return /^[A-Za-z0-9_-]{16,64}$/.test(text);
}

/** The report page of `reportId`. */
export function reportPath(reportId: string): string {
  return `/report/${encodeURIComponent(reportId)}`;
}
