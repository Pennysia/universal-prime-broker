import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { parseConfig } from "@upb/config/parse";
import type { AppModule } from "@upb/server/module";
import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { type ProcessErrorEvent, startServer } from "./main";
import { SHUTDOWN_DRAIN_MS } from "./shutdown";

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

  it("logs boot.failed without raw messages and exits 1 on unhandledRejection", async () => {
    const lines: string[] = [];
    const exits: number[] = [];
    const handlers = new Map<ProcessErrorEvent, (thrown: unknown) => void>();
    let resolveExit!: (code: number) => void;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });

    await startServer({
      config: parseConfig({ NODE_ENV: "test" }),
      port: 0,
      fetch: async () => {
        throw new Error("no network in tests");
      },
      onSignal: () => undefined,
      onProcessError: (event, handler) => {
        handlers.set(event, handler);
      },
      exit: (code) => {
        exits.push(code);
        resolveExit(code);
      },
      write: (line) => lines.push(line),
    });

    expect([...handlers.keys()]).toEqual(["unhandledRejection", "uncaughtException"]);
    const onUnhandled = handlers.get("unhandledRejection");
    expect(onUnhandled).toBeDefined();
    onUnhandled?.(new TypeError("sensitive upstream detail must never appear"));

    expect(await exited).toBe(1);
    expect(exits).toEqual([1]);
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(parsed.filter((line) => line["event"] === "boot.failed")).toEqual([
      expect.objectContaining({
        stage: "unhandledRejection",
        errorClass: "TypeError",
        errorCode: null,
      }),
    ]);
    expect(parsed.find((line) => line["event"] === "boot.stopping")).toMatchObject({
      signal: "unhandledRejection",
    });
    expect(parsed.some((line) => line["event"] === "boot.stopped")).toBe(true);
    expect(lines.join("\n")).not.toContain("sensitive upstream detail");
  });

  it("logs boot.failed with safe errorCode and exits 1 on uncaughtException", async () => {
    const lines: string[] = [];
    const exits: number[] = [];
    const handlers = new Map<ProcessErrorEvent, (thrown: unknown) => void>();
    let resolveExit!: (code: number) => void;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });

    await startServer({
      config: parseConfig({ NODE_ENV: "test" }),
      port: 0,
      fetch: async () => {
        throw new Error("no network in tests");
      },
      onSignal: () => undefined,
      onProcessError: (event, handler) => {
        handlers.set(event, handler);
      },
      exit: (code) => {
        exits.push(code);
        resolveExit(code);
      },
      write: (line) => lines.push(line),
    });

    const boom = Object.assign(new Error("private socket payload"), { code: "ECONNRESET" });
    handlers.get("uncaughtException")?.(boom);

    expect(await exited).toBe(1);
    expect(exits).toEqual([1]);
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(parsed.filter((line) => line["event"] === "boot.failed")).toEqual([
      expect.objectContaining({
        stage: "uncaughtException",
        errorClass: "Error",
        errorCode: "ECONNRESET",
      }),
    ]);
    expect(parsed.find((line) => line["event"] === "boot.stopping")).toMatchObject({
      signal: "uncaughtException",
    });
    expect(lines.join("\n")).not.toContain("private socket payload");
  });

  it("handles non-Error unhandled rejections without leaking raw string values", async () => {
    const lines: string[] = [];
    const handlers = new Map<ProcessErrorEvent, (thrown: unknown) => void>();
    let resolveExit!: (code: number) => void;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });

    await startServer({
      config: parseConfig({ NODE_ENV: "test" }),
      port: 0,
      fetch: async () => {
        throw new Error("no network in tests");
      },
      onSignal: () => undefined,
      onProcessError: (event, handler) => {
        handlers.set(event, handler);
      },
      exit: (code) => resolveExit(code),
      write: (line) => lines.push(line),
    });

    handlers.get("unhandledRejection")?.("raw secret string value");

    expect(await exited).toBe(1);
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(parsed.filter((line) => line["event"] === "boot.failed")).toEqual([
      expect.objectContaining({
        stage: "unhandledRejection",
        errorClass: "string",
        errorCode: null,
      }),
    ]);
    expect(lines.join("\n")).not.toContain("raw secret string value");
  });

  it("answers /readyz with 503 during the pre-close drain window before closing", async () => {
    const clock = fixedClock(0);
    const timers = fakeTimers(clock);
    const exits: number[] = [];
    const running = await startServer({
      config: parseConfig({ NODE_ENV: "test" }),
      port: 0,
      fetch: async () => {
        throw new Error("no network in tests");
      },
      onSignal: () => undefined,
      exit: (code) => exits.push(code),
      write: () => undefined,
      drainMs: SHUTDOWN_DRAIN_MS,
      timers,
    });

    const stopping = running.shutdown("SIGTERM");
    // Socket stays open for drainMs so external /readyz probes see 503 instead of ECONNREFUSED.
    const ready = await fetch(`http://127.0.0.1:${running.port}/readyz`);
    expect(ready.status).toBe(503);
    expect(await ready.json()).toMatchObject({
      error: { code: "unavailable", detail: { reason: "draining" } },
    });
    expect(exits).toEqual([]);

    timers.tick(SHUTDOWN_DRAIN_MS);
    await stopping;
    expect(exits).toEqual([0]);
  });
});
