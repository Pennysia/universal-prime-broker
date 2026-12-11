/**
 * Graceful shutdown, kept apart from main.ts so it can be tested with a fake server and fake
 * timers. On the first signal: mark the app draining (so /readyz returns 503 immediately),
 * close the HTTP server to stop accepting new connections and wait for active requests to
 * finish, and only then stop the app (settler, jobs, caches, plan timers). If that takes
 * longer than the grace period, open connections are cut and the process exits 1. Later
 * calls return the in-flight shutdown promise and escalate `failed = true` to exit 1.
 */
import type { AppDeps } from "@upb/server/app";
import { crashFields } from "@upb/server/infra/log";

export interface ClosableResponse {
  readonly headersSent: boolean;
  setHeader(name: string, value: string): unknown;
  once(event: "finish" | "close", listener: () => void): unknown;
  off?(event: "finish" | "close", listener: () => void): unknown;
}

export interface ClosableServer {
  close(callback: (error?: Error) => void): unknown;
  closeIdleConnections?(): void;
  closeAllConnections?(): void;
  on?(event: "request", listener: (req: unknown, res: ClosableResponse) => void): unknown;
  off?(event: "request", listener: (req: unknown, res: ClosableResponse) => void): unknown;
}

export interface ShutdownDeps {
  app: { drain?(): void; stop(): Promise<void> };
  server: ClosableServer;
  log: AppDeps["log"];
  timers: AppDeps["timers"];
  now: () => number;
  exit: (code: number) => void;
  graceMs: number;
  /** Time to keep the listener open after app.drain() so /readyz probes see 503 before close. */
  drainMs?: number;
}

export const SHUTDOWN_GRACE_MS = 20_000;
/** Pre-close drain window in production: above Caddy's 3 s /readyz poll, leaving 15 s to drain. */
export const SHUTDOWN_DRAIN_MS = 5_000;

function markConnectionClose(res: ClosableResponse): void {
  if (res.headersSent) return;
  try {
    res.setHeader("connection", "close");
  } catch {
    // Ignore if headers were flushed or HTTP/2 forbids the Connection header.
  }
}

interface ConnectionTracker {
  beginClose(): void;
  detach(): void;
}

/**
 * Tracks in-flight responses so keep-alive sockets close as soon as their active response ends.
 * Node's server.close() only closes sockets that are already idle when close() is called; an
 * in-flight HTTP/1.1 request already computed shouldKeepAlive = true and would otherwise keep
 * its socket open until keepAliveTimeout (65 s), outliving SHUTDOWN_GRACE_MS.
 */
function trackConnections(server: ClosableServer): ConnectionTracker {
  const inflight = new Set<ClosableResponse>();
  let closing = false;
  const onRequest = (_req: unknown, res: ClosableResponse) => {
    inflight.add(res);
    if (closing) markConnectionClose(res);
    const done = () => {
      if (!inflight.delete(res)) return;
      res.off?.("finish", done);
      res.off?.("close", done);
      if (closing) server.closeIdleConnections?.();
    };
    res.once("finish", done);
    res.once("close", done);
  };
  server.on?.("request", onRequest);
  return {
    beginClose() {
      closing = true;
      for (const res of inflight) markConnectionClose(res);
      server.closeIdleConnections?.();
    },
    detach() {
      server.off?.("request", onRequest);
      inflight.clear();
    },
  };
}

function closeServer(server: ClosableServer, tracker: ConnectionTracker): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      tracker.detach();
      if (error === undefined) resolve();
      else reject(error);
    });
    tracker.beginClose();
  });
}

/**
 * Returns the signal handler. Its promise settles when the process has been told to exit. A
 * shutdown that follows a failure (a boot that did not start or an uncaught error) passes
 * `failed`, so the process exits 1 even when draining and stopping succeed. Re-entrant calls
 * while a shutdown is already in progress escalate `failed` to exit 1 and return the same
 * in-flight promise so callers wait for teardown instead of exiting mid-drain.
 */
export function createShutdown(
  deps: ShutdownDeps,
): (signal: string, failed?: boolean) => Promise<void> {
  const tracker = trackConnections(deps.server);
  let pending: Promise<void> | null = null;
  let cancelDrain: (() => void) | null = null;
  let code = 0;
  let exited = false;
  const exit = (exitCode: number) => {
    if (exited) return;
    exited = true;
    deps.exit(exitCode);
  };

  const waitDrain = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        cancelDrain = null;
        deps.timers.clearTimeout(handle);
        resolve();
      };
      const handle = deps.timers.setTimeout(done, ms);
      cancelDrain = done;
    });

  const run = async (signal: string): Promise<void> => {
    const started = deps.now();
    deps.log.info("boot.stopping", { signal: signal.slice(0, 32) });
    const force = deps.timers.setTimeout(() => {
      deps.log.error("boot.failed", {
        stage: "shutdown timeout",
        errorClass: null,
        errorCode: null,
      });
      cancelDrain?.();
      tracker.detach();
      deps.server.closeAllConnections?.();
      exit(1);
    }, deps.graceMs);

    try {
      deps.app.drain?.();
    } catch (thrown) {
      code = 1;
      deps.log.error("boot.failed", { stage: "app drain", ...crashFields(thrown) });
    }
    const drainMs = Math.max(0, deps.drainMs ?? 0);
    if (deps.app.drain !== undefined && drainMs > 0 && code === 0 && !exited) {
      await waitDrain(drainMs);
    }
    if (!exited) {
      try {
        await closeServer(deps.server, tracker);
      } catch (thrown) {
        code = 1;
        deps.log.error("boot.failed", { stage: "server close", ...crashFields(thrown) });
      }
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

  return (signal, failed = false) => {
    if (failed) {
      code = 1;
      cancelDrain?.();
    }
    if (pending !== null) return pending;
    pending = run(signal);
    return pending;
  };
}
