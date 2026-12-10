/**
 * The parse step: query and body go through the route's schemas, or the request is a 400.
 * Repeated query keys are refused (no guessing which one the client meant). A schema issue is
 * passed back as a short detail; it describes the client's own input, never upstream text.
 */
import { ApiError } from "@upb/core/model/errors";
import { readJsonBody } from "./body";
import type { AnyRoute, Schema } from "./types";

export type Parsed = { ok: true; query: unknown; body: unknown } | { ok: false; error: ApiError };

const MAX_ISSUE_CHARS = 120;

function invalid(where: "query" | "body", issues: string[]): ApiError {
  const issue = (issues[0] ?? "invalid").slice(0, MAX_ISSUE_CHARS);
  return new ApiError("bad_request", `${where} invalid`, { reason: where, issue });
}

function run<T>(schema: Schema<T>, input: unknown, where: "query" | "body") {
  const result = schema.parse(input);
  return result.ok
    ? ({ ok: true, value: result.value } as const)
    : ({ ok: false, error: invalid(where, result.issues) } as const);
}

function queryObject(url: URL): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    if (Object.hasOwn(out, key)) return null;
    out[key] = value;
  }
  return out;
}

export async function parseRequest(route: AnyRoute, request: Request, url: URL): Promise<Parsed> {
  let query: unknown;
  if (route.query !== undefined) {
    const input = queryObject(url);
    if (input === null) {
      return {
        ok: false,
        error: new ApiError("bad_request", "repeated query key", { reason: "query" }),
      };
    }
    const result = run(route.query, input, "query");
    if (!result.ok) return result;
    query = result.value;
  }
  let body: unknown;
  if (route.body !== undefined) {
    const read = await readJsonBody(request, route.body.maxBytes);
    if (!read.ok) return read;
    const result = run(route.body.schema, read.value, "body");
    if (!result.ok) return result;
    body = result.value;
  }
  return { ok: true, query, body };
}
