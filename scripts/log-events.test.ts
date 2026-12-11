import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { DECLARED_EVENTS } from "../packages/server/src/infra/log";
import { REPO_ROOT } from "./repo";

const LOG_LEVELS = new Set(["debug", "info", "warn", "error"]);

interface LoggedCall {
  path: string;
  event: string;
  fields: string[];
}

function isLogObject(expr: ts.Expression): boolean {
  return (
    (ts.isIdentifier(expr) && expr.text === "log") ||
    (ts.isPropertyAccessExpression(expr) && expr.name.text === "log")
  );
}

function isLoggerCallee(expr: ts.Expression): boolean {
  if (ts.isPropertyAccessExpression(expr) && LOG_LEVELS.has(expr.name.text)) {
    return isLogObject(expr.expression);
  }
  if (ts.isElementAccessExpression(expr)) {
    return isLogObject(expr.expression);
  }
  return false;
}

function isCrashFieldsCall(expr: ts.Expression): boolean {
  return (
    ts.isCallExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === "crashFields"
  );
}

function literalKey(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text;
  }
  return null;
}

function staticFields(arg: ts.Expression | undefined): string[] {
  if (arg === undefined) return [];
  if (isCrashFieldsCall(arg)) return ["errorClass", "errorCode"];
  if (!ts.isObjectLiteralExpression(arg)) return [];
  const fields: string[] = [];
  for (const prop of arg.properties) {
    if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
      const key = literalKey(prop.name);
      if (key !== null) fields.push(key);
    } else if (ts.isSpreadAssignment(prop) && isCrashFieldsCall(prop.expression)) {
      fields.push("errorClass", "errorCode");
    }
  }
  return fields;
}

function collectLoggedCalls(path: string, text: string): LoggedCall[] {
  const sf = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const calls: LoggedCall[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isLoggerCallee(node.expression)) {
      const [eventArg, fieldsArg] = node.arguments;
      if (
        eventArg !== undefined &&
        (ts.isStringLiteral(eventArg) || ts.isNoSubstitutionTemplateLiteral(eventArg))
      ) {
        calls.push({ path, event: eventArg.text, fields: staticFields(fieldsArg) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return calls;
}

function sourceCalls(): LoggedCall[] {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter((path) => /^(packages|apps)\/.+\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path));
  const calls: LoggedCall[] = [];
  for (const path of files) {
    calls.push(...collectLoggedCalls(path, readFileSync(`${REPO_ROOT}${path}`, "utf8")));
  }
  return calls;
}

/**
 * The server's logger keeps only declared fields of declared events (infra/log.ts). Any event
 * or field omitted from DECLARED_EVENTS is silently dropped at runtime.
 */
describe("log events", () => {
  const calls = sourceCalls();

  it("every event logged in the source is declared in infra/log.ts", () => {
    const logged = new Set(calls.map((call) => call.event));
    const missing = [...logged].filter((event) => !Object.hasOwn(DECLARED_EVENTS, event)).sort();
    expect(missing).toEqual([]);
  });

  it("every statically literal field logged across packages/ and apps/ is declared", () => {
    const declared = DECLARED_EVENTS as Record<string, readonly string[]>;
    const dropped = new Set<string>();
    for (const call of calls) {
      const allowed = Object.hasOwn(declared, call.event) ? declared[call.event] : undefined;
      if (allowed === undefined) continue;
      for (const field of call.fields) {
        if (!allowed.includes(field)) {
          dropped.add(`${call.path}: ${call.event}.${field}`);
        }
      }
    }
    expect([...dropped].sort()).toEqual([]);
  });

  it("extracts static fields from both dot and computed-level log calls", () => {
    const sample = `
      log.info("http.request", { route, "status": 200, extra: 1 });
      ctx.log[ok ? "debug" : "warn"]("upstream.call", { host, provider: "x", ...crashFields(e) });
    `;
    expect(collectLoggedCalls("sample.ts", sample)).toEqual([
      { path: "sample.ts", event: "http.request", fields: ["route", "status", "extra"] },
      {
        path: "sample.ts",
        event: "upstream.call",
        fields: ["host", "provider", "errorClass", "errorCode"],
      },
    ]);
  });
});
