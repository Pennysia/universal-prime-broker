import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DECLARED_EVENTS } from "../packages/server/src/infra/log";
import { REPO_ROOT } from "./repo";

/**
 * The server's logger keeps no fields for an undeclared event (infra/log.ts), so an event a
 * module logs without declaring it loses its detail silently: a failed report said only
 * "undeclaredFields: 3". Every event name logged in the source must be declared.
 */
describe("log events", () => {
  it("every event logged in the source is declared in infra/log.ts", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter((path) => /^(packages|apps)\/.+\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path));
    const logged = new Set<string>();
    for (const path of files) {
      const text = readFileSync(`${REPO_ROOT}${path}`, "utf8");
      for (const m of text.matchAll(
        /\blog\.(?:debug|info|warn|error)\(\s*"([a-z_]+\.[a-z_.]+)"/g,
      )) {
        if (m[1] !== undefined) logged.add(m[1]);
      }
    }
    const missing = [...logged].filter((event) => !Object.hasOwn(DECLARED_EVENTS, event)).sort();
    expect(missing).toEqual([]);
  });
});
