import { describe, expect, it } from "vitest";
import { bakedApiPort } from "./smoke";

/** The shape `next build` writes to `.next/routes-manifest.json` (Next 16). */
function manifest(destination: unknown, group = "afterFiles") {
  return {
    version: 3,
    rewrites: {
      beforeFiles: [],
      afterFiles: [],
      fallback: [],
      [group]: [{ source: "/api/:path*", destination, regex: "^/api(?:/(.*))?(?:/)?$" }],
    },
  };
}

describe("bakedApiPort", () => {
  it("reads the port the build forwards /api/* to", () => {
    expect(bakedApiPort(manifest("http://127.0.0.1:60142/api/:path*"))).toBe(60142);
    expect(bakedApiPort(manifest("http://localhost:4020/api/:path*", "beforeFiles"))).toBe(4020);
  });

  it("refuses a target that is not a local http port", () => {
    expect(bakedApiPort(manifest("https://127.0.0.1:4020/api/:path*"))).toBeNull();
    expect(bakedApiPort(manifest("http://api.example.com:4020/api/:path*"))).toBeNull();
    expect(bakedApiPort(manifest("http://127.0.0.1/api/:path*"))).toBeNull();
    expect(bakedApiPort(manifest("not a url"))).toBeNull();
    expect(bakedApiPort(manifest(4020))).toBeNull();
  });

  it("is null without an /api rewrite", () => {
    expect(
      bakedApiPort({ rewrites: { beforeFiles: [], afterFiles: [], fallback: [] } }),
    ).toBeNull();
    expect(bakedApiPort({ rewrites: [] })).toBeNull();
    expect(bakedApiPort({})).toBeNull();
    expect(bakedApiPort(null)).toBeNull();
  });
});
