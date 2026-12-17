/**
 * Path matching for the route table: literal segments and ":param" segments, a 256-character
 * cap on the raw path, and trailing slashes stripped by a loop (no regular expression an
 * attacker can make backtrack). A path that exists under another method is a 405 with Allow.
 */

export const MAX_PATH_LENGTH = 256;

export interface Matchable {
  method: string;
  path: string;
}

type Segment = { literal: string } | { param: string };

interface Compiled<R extends Matchable> {
  route: R;
  segments: Segment[];
}

export type MatchResult<R extends Matchable> =
  | { kind: "found"; route: R; params: Readonly<Record<string, string>> }
  | { kind: "not_found" }
  | { kind: "method_not_allowed"; allow: string[] }
  | { kind: "bad_path" };

export interface RouteTable<R extends Matchable> {
  match(method: string, rawPath: string): MatchResult<R>;
  readonly routes: readonly R[];
}

/** "/a/b///" → "/a/b"; "/" stays "/". */
export function stripTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 1 && path.charCodeAt(end - 1) === 0x2f) end--;
  return path.slice(0, end);
}

function compile(path: string): Segment[] {
  if (!path.startsWith("/") || path.length > MAX_PATH_LENGTH) {
    throw new RangeError(`route path ${path}: must start with / and fit the cap`);
  }
  if (path !== "/" && path.endsWith("/")) {
    throw new RangeError(`route path ${path}: no trailing slash`);
  }
  return path
    .slice(1)
    .split("/")
    .map((part) => {
      if (part === "") throw new RangeError(`route path ${path}: empty segment`);
      if (part.startsWith(":")) {
        const name = part.slice(1);
        if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(name)) {
          throw new RangeError(`route path ${path}: bad parameter ${part}`);
        }
        return { param: name };
      }
      return { literal: part };
    });
}

type SegmentMatch = Record<string, string> | "no" | "bad";

function matchSegments(segments: Segment[], parts: string[]): SegmentMatch {
  if (segments.length !== parts.length) return "no";
  const params: Record<string, string> = {};
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const part = parts[i] ?? "";
    if (segment === undefined) return "no";
    if ("literal" in segment) {
      if (segment.literal !== part) return "no";
      continue;
    }
    if (part === "") return "no";
    try {
      params[segment.param] = decodeURIComponent(part);
    } catch {
      return "bad";
    }
  }
  return params;
}

/** Count literal segments so exact static routes always beat parameterized routes. */
function literalCount(segments: readonly Segment[]): number {
  let count = 0;
  for (const s of segments) if ("literal" in s) count += 1;
  return count;
}

/** Builds the table once; duplicate method + path pairs and malformed paths throw. */
export function routeTable<R extends Matchable>(routes: readonly R[]): RouteTable<R> {
  const compiled: Compiled<R>[] = [];
  const seen = new Set<string>();
  for (const route of routes) {
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) throw new RangeError(`duplicate route ${key}`);
    seen.add(key);
    compiled.push({ route, segments: compile(route.path) });
  }
  compiled.sort((a, b) => literalCount(b.segments) - literalCount(a.segments));
  return {
    routes,
    match(method, rawPath) {
      if (rawPath.length > MAX_PATH_LENGTH || !rawPath.startsWith("/")) return { kind: "bad_path" };
      const path = stripTrailingSlashes(rawPath);
      const parts = path === "/" ? [] : path.slice(1).split("/");
      const allow = new Set<string>();
      for (const entry of compiled) {
        const result = matchSegments(entry.segments, parts);
        if (result === "no") continue;
        if (result === "bad") return { kind: "bad_path" };
        if (entry.route.method === method) {
          return { kind: "found", route: entry.route, params: Object.freeze(result) };
        }
        allow.add(entry.route.method);
      }
      if (allow.size > 0) return { kind: "method_not_allowed", allow: [...allow].sort() };
      return { kind: "not_found" };
    },
  };
}
