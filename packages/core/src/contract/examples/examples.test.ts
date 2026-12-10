import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseWire } from "../codec";
import { ErrorBodySchema } from "../errors";
import { MetaViewSchema } from "../meta";
import {
  BuildRequestSchema,
  BuildTicketSchema,
  OrderViewSchema,
  SubmitRequestSchema,
} from "../order";
import type { WireSchema } from "../primitives";
import { QuoteBookSchema, QuoteRequestSchema } from "../quote";
import {
  CreateReportResponseSchema,
  FillRowSchema,
  ReportSummarySchema,
  ReportViewSchema,
} from "../report";
import { TokenListSchema } from "../tokens";
import { META_EXAMPLE, META_UNRESOLVED_EXAMPLE } from "./meta";
import {
  BUILD_REQUEST_EXAMPLE,
  BUILD_TICKET_EXAMPLE,
  ERROR_EXAMPLE,
  ORDER_VIEW_EXAMPLE,
  SUBMIT_REQUEST_EXAMPLE,
} from "./order";
import { QUOTE_BOOK_EXAMPLE, QUOTE_REQUEST_EXAMPLE } from "./quote";
import {
  CREATE_REPORT_RESPONSE_EXAMPLE,
  FILL_ROW_EXAMPLE,
  REPORT_SUMMARY_EXAMPLE,
  REPORT_VIEW_EXAMPLE,
} from "./report";
import { TOKENS_EXAMPLE } from "./tokens";

const CASES: [string, WireSchema<unknown>, unknown][] = [
  ["meta", MetaViewSchema, META_EXAMPLE],
  ["meta unresolved", MetaViewSchema, META_UNRESOLVED_EXAMPLE],
  ["tokens", TokenListSchema, TOKENS_EXAMPLE],
  ["quote request", QuoteRequestSchema, QUOTE_REQUEST_EXAMPLE],
  ["quote book", QuoteBookSchema, QUOTE_BOOK_EXAMPLE],
  ["build request", BuildRequestSchema, BUILD_REQUEST_EXAMPLE],
  ["build ticket", BuildTicketSchema, BUILD_TICKET_EXAMPLE],
  ["submit request", SubmitRequestSchema, SUBMIT_REQUEST_EXAMPLE],
  ["order view", OrderViewSchema, ORDER_VIEW_EXAMPLE],
  ["error", ErrorBodySchema, ERROR_EXAMPLE],
  ["fill row", FillRowSchema, FILL_ROW_EXAMPLE],
  ["report summary", ReportSummarySchema, REPORT_SUMMARY_EXAMPLE],
  ["report view", ReportViewSchema, REPORT_VIEW_EXAMPLE],
  ["create report response", CreateReportResponseSchema, CREATE_REPORT_RESPONSE_EXAMPLE],
];

const SENTINEL = "CONSTRUCTED-EXAMPLE";

describe("constructed examples", () => {
  it.each(CASES)("%s parses with its schema", (_name, schema, example) => {
    const parsed = parseWire(schema, example);
    expect(parsed.ok ? [] : parsed.issues).toEqual([]);
  });

  it("every example file embeds the sentinel in a string value", () => {
    const dir = new URL("./", import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const source = readFileSync(new URL(file, dir), "utf8");
      expect(source.includes(`"${SENTINEL}"`), file).toBe(true);
    }
    expect(JSON.stringify(TOKENS_EXAMPLE)).toContain(SENTINEL);
    expect(JSON.stringify(QUOTE_BOOK_EXAMPLE)).toContain(SENTINEL);
    expect(JSON.stringify(REPORT_VIEW_EXAMPLE)).toContain(SENTINEL);
    expect(JSON.stringify(META_EXAMPLE)).toContain(SENTINEL);
  });
});
