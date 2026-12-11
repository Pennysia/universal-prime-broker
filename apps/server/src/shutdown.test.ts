import { Agent, createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createShutdown, SHUTDOWN_DRAIN_MS, SHUTDOWN_GRACE_MS } from "./shutdown";

/** A server whose close() completes only when the test says so. */
function fakeServer(steps: string[]) {
  let finish: (error?: Error) => void = () => undefined;
  return {
    server: {
      close(callback: (error?: Error) => void) {
        steps.push("server.close");
        finish = callback;
      },
      closeAllConnections() {
        steps.push("server.closeAllConnections");
      },
    },
    finishClose: (error?: Error) => finish(error),
  };
}

interface SetupOptions {
  withDrain?: boolean;
  drain?: () => void;
  stop?: () => Promise<void>;
  drainMs?: number;
}

function setup(options: SetupOptions = {}) {
  const steps: string[] = [];
  const clock = fixedClock(0);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { server, finishClose } = fakeServer(steps);
  const withDrain = options.withDrain ?? true;
  const app = {
    ...(withDrain
      ? {
          drain: () => {
            steps.push("app.drain");
            options.drain?.();
          },
        }
      : {}),
    stop: async () => {
      steps.push("app.stop");
      await options.stop?.();
    },
  };
  const shutdown = createShutdown({
    app,
    server,
    log,
    timers,
    now: () => clock.now(),
    exit: (code) => steps.push(`exit ${code}`),
    graceMs: SHUTDOWN_GRACE_MS,
    ...(options.drainMs !== undefined ? { drainMs: options.drainMs } : {}),
  });
  return { steps, clock, timers, log, shutdown, finishClose };
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("createShutdown", () => {
  it("uses a 20 s grace period above the submit deadline", () => {
    expect(SHUTDOWN_GRACE_MS).toBe(20_000);
  });

  it("drains the app, waits for server.close, then stops the app and exits 0", async () => {
    const { steps, shutdown, finishClose, clock, log, timers } = setup();
    const done = shutdown("SIGTERM");
    await settle();
    expect(steps).toEqual(["app.drain", "server.close"]);
    clock.advance(250);
    finishClose();
    await done;
    expect(steps).toEqual(["app.drain", "server.close", "app.stop", "exit 0"]);
    expect(log.events()).toEqual(["boot.stopping", "boot.stopped"]);
    expect(log.entries[0]?.fields).toEqual({ signal: "SIGTERM" });
    expect(log.entries[1]?.fields).toEqual({ ms: 250 });
    expect(timers.pending()).toBe(0);
  });

  it("works when app.drain is omitted", async () => {
    const { steps, shutdown, finishClose } = setup({ withDrain: false });
    const done = shutdown("SIGTERM");
    await settle();
    expect(steps).toEqual(["server.close"]);
    finishClose();
    await done;
    expect(steps).toEqual(["server.close", "app.stop", "exit 0"]);
  });

  it("exits 1 after a failure even when draining, closing and stopping succeed", async () => {
    const { steps, shutdown, finishClose } = setup();
    const done = shutdown("start_failed", true);
    await settle();
    finishClose();
    await done;
    expect(steps).toEqual(["app.drain", "server.close", "app.stop", "exit 1"]);
  });

  it("returns the in-flight promise on a second signal without running teardown twice", async () => {
    const { steps, shutdown, finishClose } = setup();
    const first = shutdown("SIGTERM");
    const second = shutdown("SIGINT");
    expect(second).toBe(first);
    await settle();
    finishClose();
    await Promise.all([first, second]);
    expect(steps.filter((step) => step === "app.drain")).toHaveLength(1);
    expect(steps.filter((step) => step === "app.stop")).toHaveLength(1);
    expect(steps.filter((step) => step.startsWith("exit"))).toEqual(["exit 0"]);
  });

  it("escalates exit code to 1 and awaits teardown when a failure arrives mid-shutdown", async () => {
    const stopGate = deferred();
    const { steps, shutdown, finishClose } = setup({ stop: () => stopGate.promise });
    const first = shutdown("SIGTERM");
    await settle();

    let secondResolved = false;
    const second = shutdown("uncaughtException", true).then(() => {
      secondResolved = true;
    });
    await settle();
    expect(secondResolved).toBe(false);

    finishClose();
    await settle();
    expect(steps).toEqual(["app.drain", "server.close", "app.stop"]);
    expect(secondResolved).toBe(false);

    stopGate.resolve();
    await Promise.all([first, second]);
    expect(secondResolved).toBe(true);
    expect(steps).toEqual(["app.drain", "server.close", "app.stop", "exit 1"]);
  });

  it("escalates exit code to 1 when a failure arrives while app.stop() is running", async () => {
    const stopGate = deferred();
    const { steps, shutdown, finishClose } = setup({ stop: () => stopGate.promise });
    const first = shutdown("SIGTERM");
    await settle();
    finishClose();
    await settle();
    expect(steps).toEqual(["app.drain", "server.close", "app.stop"]);

    const second = shutdown("unhandledRejection", true);
    expect(second).toBe(first);
    stopGate.resolve();
    await second;
    expect(steps).toEqual(["app.drain", "server.close", "app.stop", "exit 1"]);
  });

  it("closes an in-flight HTTP/1.1 keep-alive connection cleanly before app.stop() runs", async () => {
    const steps: string[] = [];
    const clock = fixedClock(0);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const entered = deferred();
    const release = deferred();
    let appStopped = false;

    const server = createServer((_req, res) => {
      steps.push("request.start");
      entered.resolve();
      void release.promise.then(() => {
        steps.push("request.end");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, appStopped }));
      });
    });
    server.keepAliveTimeout = 65_000;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    const shutdown = createShutdown({
      app: {
        drain: () => {
          steps.push("app.drain");
        },
        stop: async () => {
          appStopped = true;
          steps.push("app.stop");
        },
      },
      server,
      log,
      timers,
      now: () => clock.now(),
      exit: (code) => steps.push(`exit ${code}`),
      graceMs: SHUTDOWN_GRACE_MS,
    });

    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    try {
      const responsePromise = new Promise<{
        status: number;
        connection: string | undefined;
        body: string;
      }>((resolve, reject) => {
        const req = httpRequest(
          { hostname: "127.0.0.1", port, path: "/in-flight", agent },
          (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => {
              body += chunk;
            });
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                connection: res.headers.connection,
                body,
              }),
            );
          },
        );
        req.on("error", reject);
        req.end();
      });
      await entered.promise;

      const done = shutdown("SIGTERM");
      await settle();
      expect(steps).toEqual(["request.start", "app.drain"]);
      expect(appStopped).toBe(false);

      release.resolve();
      const response = await responsePromise;
      await done;

      expect(response.status).toBe(200);
      expect(response.connection).toBe("close");
      expect(JSON.parse(response.body)).toEqual({ ok: true, appStopped: false });
      expect(steps).toEqual(["request.start", "app.drain", "request.end", "app.stop", "exit 0"]);
      expect(timers.pending()).toBe(0);
    } finally {
      agent.destroy();
    }
  });

  it("closes a keep-alive connection after a response whose headers were already sent", async () => {
    const steps: string[] = [];
    const clock = fixedClock(0);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const entered = deferred();
    const release = deferred();

    const server = createServer((_req, res) => {
      steps.push("request.start");
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("part-1:");
      entered.resolve();
      void release.promise.then(() => {
        steps.push("request.end");
        res.end("part-2");
      });
    });
    server.keepAliveTimeout = 65_000;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    const shutdown = createShutdown({
      app: {
        stop: async () => {
          steps.push("app.stop");
        },
      },
      server,
      log,
      timers,
      now: () => clock.now(),
      exit: (code) => steps.push(`exit ${code}`),
      graceMs: SHUTDOWN_GRACE_MS,
    });

    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    try {
      const responsePromise = new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = httpRequest({ hostname: "127.0.0.1", port, path: "/stream", agent }, (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            body += chunk;
          });
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        });
        req.on("error", reject);
        req.end();
      });
      await entered.promise;

      const done = shutdown("SIGTERM");
      await settle();
      release.resolve();
      const response = await responsePromise;
      await done;

      expect(response).toEqual({ status: 200, body: "part-1:part-2" });
      expect(steps).toEqual(["request.start", "request.end", "app.stop", "exit 0"]);
      expect(timers.pending()).toBe(0);
    } finally {
      agent.destroy();
    }
  });

  it("cuts connections and exits 1 when the grace period runs out", async () => {
    const { steps, shutdown, timers, log, finishClose } = setup();
    const done = shutdown("SIGTERM");
    await settle();
    timers.tick(SHUTDOWN_GRACE_MS - 1);
    expect(steps).toEqual(["app.drain", "server.close"]);
    timers.tick(1);
    expect(steps).toEqual(["app.drain", "server.close", "server.closeAllConnections", "exit 1"]);
    expect(log.entries.find((entry) => entry.event === "boot.failed")?.fields).toMatchObject({
      stage: "shutdown timeout",
    });
    // The close finishing later does not stop the app or exit a second time.
    finishClose();
    await done;
    expect(steps.filter((step) => step === "app.stop")).toEqual([]);
    expect(steps.filter((step) => step.startsWith("exit"))).toEqual(["exit 1"]);
  });

  it("still stops the app and exits 1 when server.close fails", async () => {
    const { steps, shutdown, finishClose, log } = setup();
    const done = shutdown("SIGTERM");
    await settle();
    finishClose(new Error("socket secret error"));
    await done;
    expect(steps).toEqual(["app.drain", "server.close", "app.stop", "exit 1"]);
    expect(log.entries.find((entry) => entry.event === "boot.failed")?.fields).toMatchObject({
      stage: "server close",
      errorClass: "Error",
    });
    expect(JSON.stringify(log.entries)).not.toContain("socket secret error");
  });

  it("still closes the server and stops the app when drain throws, and exits 1", async () => {
    const { steps, shutdown, finishClose, log } = setup({
      drain: () => {
        throw new TypeError("drain secret detail");
      },
    });
    const done = shutdown("SIGTERM");
    await settle();
    finishClose();
    await done;
    expect(steps).toEqual(["app.drain", "server.close", "app.stop", "exit 1"]);
    expect(log.entries.find((entry) => entry.event === "boot.failed")?.fields).toMatchObject({
      stage: "app drain",
      errorClass: "TypeError",
    });
    expect(JSON.stringify(log.entries)).not.toContain("drain secret detail");
  });

  it("logs boot.failed and exits 1 when the app fails to stop after closing", async () => {
    const { steps, shutdown, finishClose, log } = setup({
      stop: async () => {
        throw new RangeError("settler stuck");
      },
    });
    const done = shutdown("SIGTERM");
    await settle();
    finishClose();
    await done;
    expect(steps).toEqual(["app.drain", "server.close", "app.stop", "exit 1"]);
    expect(log.entries.find((entry) => entry.event === "boot.failed")?.fields).toMatchObject({
      stage: "app stop",
      errorClass: "RangeError",
    });
    expect(JSON.stringify(log.entries)).not.toContain("settler stuck");
  });

  it("holds the listener open for drainMs after app.drain() before calling server.close()", async () => {
    expect(SHUTDOWN_DRAIN_MS).toBe(5_000);
    const { steps, shutdown, timers, finishClose } = setup({ drainMs: SHUTDOWN_DRAIN_MS });
    const done = shutdown("SIGTERM");
    await settle();
    expect(steps).toEqual(["app.drain"]);

    timers.tick(SHUTDOWN_DRAIN_MS - 1);
    await settle();
    expect(steps).toEqual(["app.drain"]);

    timers.tick(1);
    await settle();
    expect(steps).toEqual(["app.drain", "server.close"]);

    finishClose();
    await done;
    expect(steps).toEqual(["app.drain", "server.close", "app.stop", "exit 0"]);
    expect(timers.pending()).toBe(0);
  });

  it("cuts the drain wait short and exits 1 if a crash arrives mid-drain", async () => {
    const { steps, shutdown, timers, finishClose } = setup({ drainMs: SHUTDOWN_DRAIN_MS });
    const first = shutdown("SIGTERM");
    await settle();
    expect(steps).toEqual(["app.drain"]);

    const second = shutdown("uncaughtException", true);
    expect(second).toBe(first);
    await settle();
    expect(steps).toEqual(["app.drain", "server.close"]);

    finishClose();
    await first;
    expect(steps).toEqual(["app.drain", "server.close", "app.stop", "exit 1"]);
    expect(timers.pending()).toBe(0);
  });
});
