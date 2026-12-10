import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createShutdown, SHUTDOWN_GRACE_MS } from "./shutdown";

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

function setup(stop: () => Promise<void> = async () => undefined) {
  const steps: string[] = [];
  const clock = fixedClock(0);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { server, finishClose } = fakeServer(steps);
  const shutdown = createShutdown({
    app: {
      stop: async () => {
        steps.push("app.stop");
        await stop();
      },
    },
    server,
    log,
    timers,
    now: () => clock.now(),
    exit: (code) => steps.push(`exit ${code}`),
    graceMs: SHUTDOWN_GRACE_MS,
  });
  return { steps, clock, timers, log, shutdown, finishClose };
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe("createShutdown", () => {
  it("exits 1 after a failure even when stopping succeeds", async () => {
    const { steps, shutdown, finishClose } = setup();
    const done = shutdown("start_failed", true);
    await settle();
    finishClose();
    await done;
    expect(steps).toEqual(["app.stop", "server.close", "exit 1"]);
  });

  it("stops the app, then closes the server, then exits 0", async () => {
    const { steps, shutdown, finishClose, clock, log, timers } = setup();
    const done = shutdown("SIGTERM");
    await settle();
    expect(steps).toEqual(["app.stop", "server.close"]);
    clock.advance(250);
    finishClose();
    await done;
    expect(steps).toEqual(["app.stop", "server.close", "exit 0"]);
    expect(log.events()).toEqual(["boot.stopping", "boot.stopped"]);
    expect(log.entries[1]?.fields).toEqual({ ms: 250 });
    expect(timers.pending()).toBe(0);
  });

  it("ignores a second signal while stopping", async () => {
    const { steps, shutdown, finishClose } = setup();
    const first = shutdown("SIGTERM");
    await shutdown("SIGINT");
    await settle();
    finishClose();
    await first;
    expect(steps.filter((step) => step === "app.stop")).toHaveLength(1);
    expect(steps.filter((step) => step.startsWith("exit"))).toEqual(["exit 0"]);
  });

  it("cuts connections and exits 1 when the grace period runs out", async () => {
    const { steps, shutdown, timers, log, finishClose } = setup();
    const done = shutdown("SIGTERM");
    await settle();
    timers.tick(SHUTDOWN_GRACE_MS - 1);
    expect(steps).toEqual(["app.stop", "server.close"]);
    timers.tick(1);
    expect(steps).toEqual(["app.stop", "server.close", "server.closeAllConnections", "exit 1"]);
    expect(log.entries.find((entry) => entry.event === "boot.failed")?.fields).toMatchObject({
      stage: "shutdown timeout",
    });
    // The close finishing later does not exit a second time.
    finishClose();
    await done;
    expect(steps.filter((step) => step.startsWith("exit"))).toEqual(["exit 1"]);
  });

  it("still closes the server when the app fails to stop, and exits 1", async () => {
    const { steps, shutdown, finishClose, log } = setup(async () => {
      throw new RangeError("settler stuck");
    });
    const done = shutdown("SIGTERM");
    await settle();
    finishClose();
    await done;
    expect(steps).toEqual(["app.stop", "server.close", "exit 1"]);
    expect(JSON.stringify(log.entries)).not.toContain("settler stuck");
  });
});
