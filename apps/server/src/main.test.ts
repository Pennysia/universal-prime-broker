import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { parseConfig } from "@upb/config/parse";
import type { AppModule } from "@upb/server/module";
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

  it("exits 1 and logs the stage when a module fails to start", async () => {
    const lines: string[] = [];
    const exits: number[] = [];
    const failing: AppModule<"meta"> = {
      id: "meta",
      create: () => ({
        routes: [],
        api: {
          meta: () => {
            throw new Error("unused");
          },
        },
        start: async () => {
          throw new Error("plan probe failed");
        },
      }),
    };
    await expect(
      startServer({
        config: parseConfig({ NODE_ENV: "test" }),
        port: 0,
        fetch: async () => {
          throw new Error("no network in tests");
        },
        overrides: { modules: [failing] },
        onSignal: () => undefined,
        exit: (code) => exits.push(code),
        write: (line) => lines.push(line),
      }),
    ).rejects.toThrow("plan probe failed");
    expect(exits).toEqual([1]);
    const failed = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line["event"] === "boot.failed");
    expect(failed).toEqual([expect.objectContaining({ stage: "start", errorClass: "Error" })]);
  });

  it("logs boot.failed at the listen stage when the port is taken", async () => {
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(0, "127.0.0.1", resolve));
    const port = (taken.address() as { port: number }).port;
    const lines: string[] = [];
    try {
      await expect(
        startServer({
          config: parseConfig({ NODE_ENV: "test" }),
          port,
          fetch: async () => {
            throw new Error("no network in tests");
          },
          onSignal: () => undefined,
          exit: () => undefined,
          write: (line) => lines.push(line),
        }),
      ).rejects.toThrow();
    } finally {
      await new Promise((resolve) => taken.close(resolve));
    }
    const failed = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line["event"] === "boot.failed");
    expect(failed).toEqual([expect.objectContaining({ stage: "listen", errorCode: "EADDRINUSE" })]);
  });
});
