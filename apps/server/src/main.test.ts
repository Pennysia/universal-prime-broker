import { readFileSync } from "node:fs";
import { parseConfig } from "@upb/config/parse";
import { describe, expect, it } from "vitest";
import { startServer } from "./main";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  scripts: Record<string, string>;
};

describe("package scripts", () => {
  it("run from source with tsx and read the root .env when it exists", () => {
    expect(pkg.scripts["dev"]).toBe("tsx watch --env-file-if-exists=../../.env src/main.ts");
    expect(pkg.scripts["start"]).toBe("tsx --env-file-if-exists=../../.env src/main.ts");
  });
});

describe("startServer", () => {
  it("boots on port 0 with the defaults, answers /healthz, and shuts down cleanly", async () => {
    const lines: string[] = [];
    const signals: string[] = [];
    const exits: number[] = [];
    const running = await startServer({
      config: parseConfig({ NODE_ENV: "test" }),
      port: 0,
      // No upstream may be called while booting or answering health.
      fetch: async () => {
        throw new Error("no network in tests");
      },
      onSignal: (signal) => signals.push(signal),
      exit: (code) => exits.push(code),
      write: (line) => lines.push(line),
    });
    try {
      expect(running.port).toBeGreaterThan(0);
      expect(signals).toEqual(["SIGTERM", "SIGINT"]);
      const response = await fetch(`http://127.0.0.1:${running.port}/healthz`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "ok" });
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    } finally {
      await running.shutdown("SIGTERM");
    }
    expect(exits).toEqual([0]);
    const events = lines.map((line) => (JSON.parse(line) as { event: string }).event);
    expect(events).toContain("boot.listening");
    expect(events).toContain("http.request");
    expect(events.slice(-2)).toEqual(["boot.stopping", "boot.stopped"]);
  });
});
