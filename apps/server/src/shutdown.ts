/**
 * Graceful shutdown, kept apart from main.ts so it can be tested with a fake server and fake
 * timers. On the first signal: mark the app draining (so /readyz returns 503 immediately),
 * close the HTTP server to stop accepting new connections and wait for active requests to
 * finish, and only then stop the app (settler, jobs, caches, plan timers). If that takes
 * longer than the grace period, open connections are cut and the process exits 1. Later
 * signals are ignored.
 */
import type { AppDeps } from "@upb/server/app";
import { crashFields } from "@upb/server/infra/log";

export interface ClosableServer {
  close(callback: (error?: Error) => void): unknown;
  closeAllConnections?(): void;
}

export interface ShutdownDeps {
  app: { drain?(): void; stop(): Promise<void> };
  server: ClosableServer;
  log: AppDeps["log"];
  timers: AppDeps["timers"];
  now: () => number;
  exit: (code: number) => void;
  graceMs: number;
}

export const SHUTDOWN_GRACE_MS = 20_000;

function closeServer(server: ClosableServer): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

/**
 * Returns the signal handler. Its promise settles when the process has been told to exit. A
 * shutdown that follows a failure (a boot that did not start or an uncaught error) passes
 * `failed`, so the process exits 1 even when draining and stopping succeed.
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
    deps.log.info("boot.stopping", { signal: signal.slice(0, 32) });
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
      deps.app.drain?.();
    } catch (thrown) {
      code = 1;
      deps.log.error("boot.failed", { stage: "app drain", ...crashFields(thrown) });
    }
    try {
      await closeServer(deps.server);
    } catch (thrown) {
      code = 1;
      deps.log.error("boot.failed", { stage: "server close", ...crashFields(thrown) });
    }
    if (!exited) {
      try {
        await deps.app.stop();
      } catch (thrown) {
        code = 1;
        deps.log.error("boot.failed", { stage: "app stop", ...crashFields(thrown) });
      }
    }
    deps.timers.clearTimeout(force);
    if (exited) return;
    deps.log.info("boot.stopped", { ms: Math.max(0, deps.now() - started) });
    exit(code);
  };
}
