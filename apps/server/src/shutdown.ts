/**
 * Graceful shutdown, kept apart from main.ts so it can be tested with a fake server and fake
 * timers. On the first signal: stop the app (settler, jobs, caches, plan timers), then close
 * the HTTP server, which waits for requests in flight. If that takes longer than the grace
 * period, open connections are cut and the process exits 1. Later signals are ignored.
 */
import type { AppDeps } from "@upb/server/app";
import { crashFields } from "@upb/server/infra/log";

export interface ClosableServer {
  close(callback: (error?: Error) => void): unknown;
  closeAllConnections?(): void;
}

export interface ShutdownDeps {
  app: { stop(): Promise<void> };
  server: ClosableServer;
  log: AppDeps["log"];
  timers: AppDeps["timers"];
  now: () => number;
  exit: (code: number) => void;
  graceMs: number;
}

export const SHUTDOWN_GRACE_MS = 10_000;

function closeServer(server: ClosableServer): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

/**
 * Returns the signal handler. Its promise settles when the process has been told to exit. A
 * shutdown that follows a failure (a boot that did not start) passes `failed`, so the process
 * exits 1 even when stopping itself goes well.
 */
export function createShutdown(
  deps: ShutdownDeps,
): (signal: string, failed?: boolean) => Promise<void> {
  let stopping = false;
  let exited = false;
  const exit = (code: number) => {
    if (exited) return;
    exited = true;
    deps.exit(code);
  };

  return async (signal, failed = false) => {
    if (stopping) return;
    stopping = true;
    const started = deps.now();
    deps.log.info("boot.stopping", { signal: signal.slice(0, 16) });
    const force = deps.timers.setTimeout(() => {
      deps.log.error("boot.failed", {
        stage: "shutdown timeout",
        errorClass: null,
        errorCode: null,
      });
      deps.server.closeAllConnections?.();
      exit(1);
    }, deps.graceMs);

    let code = failed ? 1 : 0;
    try {
      await deps.app.stop();
    } catch (thrown) {
      code = 1;
      deps.log.error("boot.failed", { stage: "app stop", ...crashFields(thrown) });
    }
    try {
      await closeServer(deps.server);
    } catch (thrown) {
      code = 1;
      deps.log.error("boot.failed", { stage: "server close", ...crashFields(thrown) });
    }
    deps.timers.clearTimeout(force);
    if (exited) return;
    deps.log.info("boot.stopped", { ms: Math.max(0, deps.now() - started) });
    exit(code);
  };
}
