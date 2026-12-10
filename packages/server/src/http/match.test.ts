import { describe, expect, it } from "vitest";
import { MAX_PATH_LENGTH, routeTable, stripTrailingSlashes } from "./match";

const ROUTES = [
  { method: "GET", path: "/healthz" },
  { method: "GET", path: "/api/v1/meta" },
  { method: "GET", path: "/api/v1/orders/:id" },
  { method: "POST", path: "/api/v1/orders" },
  { method: "POST", path: "/api/v1/orders/:id/submit" },
] as const;

const table = routeTable(ROUTES);

describe("stripTrailingSlashes", () => {
  it.each([
    ["/a/b///", "/a/b"],
    ["/a", "/a"],
    ["/", "/"],
    ["////", "/"],
    ["////x", "////x"],
    [`/x${"/".repeat(10_000)}`, "/x"],
  ])("%j → %j", (input, expected) => {
    expect(stripTrailingSlashes(input)).toBe(expected);
  });
});

describe("routeTable.match", () => {
  it.each([
    ["GET", "/healthz", "/healthz", {}],
    ["GET", "/healthz/", "/healthz", {}],
    ["GET", "/api/v1/meta//", "/api/v1/meta", {}],
    ["GET", "/api/v1/orders/abc", "/api/v1/orders/:id", { id: "abc" }],
    ["GET", "/api/v1/orders/a%20b", "/api/v1/orders/:id", { id: "a b" }],
    ["GET", "/api/v1/orders/a%2Fb", "/api/v1/orders/:id", { id: "a/b" }],
    ["POST", "/api/v1/orders/xyz/submit/", "/api/v1/orders/:id/submit", { id: "xyz" }],
  ])("%s %s matches %s", (method, path, template, params) => {
    const result = table.match(method, path);
    expect(result.kind).toBe("found");
    if (result.kind !== "found") return;
    expect(result.route.path).toBe(template);
    expect(result.params).toEqual(params);
  });

  it.each([
    "////x",
    "//healthz",
    "/api//v1/meta",
    "/api/v1/orders//submit",
    "/API/v1/meta",
    "/nope",
    "/",
  ])("%s is not found", (path) => {
    expect(table.match("GET", path)).toEqual({ kind: "not_found" });
  });

  it("answers 405 with Allow for a known path under another method", () => {
    expect(table.match("DELETE", "/api/v1/orders")).toEqual({
      kind: "method_not_allowed",
      allow: ["POST"],
    });
    expect(table.match("POST", "/api/v1/orders/abc")).toEqual({
      kind: "method_not_allowed",
      allow: ["GET"],
    });
    expect(table.match("HEAD", "/healthz")).toEqual({ kind: "method_not_allowed", allow: ["GET"] });
  });

  it("treats a trailing-slash collection path as its parent", () => {
    expect(table.match("POST", "/api/v1/orders/").kind).toBe("found");
  });

  it("refuses malformed percent-encoding and over-long paths", () => {
    expect(table.match("GET", "/api/v1/orders/%E0%A4%A").kind).toBe("bad_path");
    expect(table.match("GET", `/${"a".repeat(MAX_PATH_LENGTH)}`).kind).toBe("bad_path");
    expect(table.match("GET", `/healthz${"/".repeat(MAX_PATH_LENGTH)}`).kind).toBe("bad_path");
    expect(table.match("GET", "healthz").kind).toBe("bad_path");
  });

  it("refuses bad route tables at build time", () => {
    expect(() => routeTable([...ROUTES, { method: "GET", path: "/healthz" }])).toThrow(/duplicate/);
    expect(() => routeTable([{ method: "GET", path: "/a/" }])).toThrow(/trailing/);
    expect(() => routeTable([{ method: "GET", path: "/a//b" }])).toThrow(/empty/);
    expect(() => routeTable([{ method: "GET", path: "/a/:1x" }])).toThrow(/parameter/);
    expect(() => routeTable([{ method: "GET", path: "a" }])).toThrow(RangeError);
  });
});
