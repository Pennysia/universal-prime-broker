/**
 * The API process: parse the config once, build the app, serve it with @hono/node-server on
 * API_HOST:API_PORT, then start the app. SIGTERM or SIGINT drains the app, closes the server,
 * stops the app and exits (exit 1 if that does not finish within the grace period). Unhandled
 * rejections and uncaught exceptions log boot.failed via crashFields and trigger the same
 * shutdown with exit 1. A boot that fails at create, listen or start logs boot.failed with
 * that stage and exits 1. The only file allowed to call serve() and process.on().
 */
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { loadConfig } from "@upb/config/load";
import { ConfigError } from "@upb/config/parse";
import type { Config } from "@upb/config/schema";
import { type App, type AppDeps, type AppOverrides, createApp } from "@upb/server/app";
import { errorOf } from "@upb/server/http/respond";
import { crashFields, createLogger } from "@upb/server/infra/log";
import { createShutdown, SHUTDOWN_DRAIN_MS, SHUTDOWN_GRACE_MS } from "./shutdown";

/**
 * Node HTTP timeouts. keepAliveTimeout 65 s: Next's rewrite proxy keeps idle sockets with no
 * timeout of its own, so a short server timeout races it into "failed to proxy" errors.
 * headersTimeout and requestTimeout bound how long a client may take to send its request;
 * Node refuses headersTimeout > requestTimeout, so the two are equal.
 */
export const SERVER_OPTIONS = {
  keepAliveTimeout: 65_000,
  headersTimeout: 60_000,
  requestTimeout: 60_000,
} as const;

type Clock = AppDeps["clock"];

export type ProcessErrorEvent = "unhandledRejection" | "uncaughtException";

export interface StartOptions {
  config: Config;
  /** Overrides the configured port (tests pass 0 for a free one). */
  port?: number;
  fetch?: AppDeps["fetch"];
  overrides?: AppOverrides;
  /** Signal registration; tests pass a recorder instead of the process. */
  onSignal?: (signal: "SIGTERM" | "SIGINT", handler: () => void) => void;
  /** Crash-event registration; tests pass a recorder instead of the process. */
  onProcessError?: (event: ProcessErrorEvent, handler: (thrown: unknown) => void) => void;
  exit?: (code: number) => void;
  write?: (line: string) => void;
  /** Optional pre-close readiness drain delay; defaults to SHUTDOWN_DRAIN_MS in production. */
  drainMs?: number;
  /** Optional timers override (tests pass fakeTimers to exercise shutdown windows without sleeping). */
  timers?: AppDeps["timers"];
}

export interface Running {
  app: App;
  port: number;
  shutdown(signal: string): Promise<void>;
}

function processDeps(options: StartOptions): AppDeps {
  const clock: Clock = { now: () => Date.now() as ReturnType<Clock["now"]> };
  const write = options.write ?? ((line: string) => process.stdout.write(`${line}\n`));
  return {
    clock,
    fetch: options.fetch ?? globalThis.fetch,
    log: createLogger({ level: options.config.logLevel, write, now: () => clock.now() }),
    random: (n) => new Uint8Array(randomBytes(n)),
    timers: options.timers ?? {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
      setInterval: (fn, ms) => setInterval(fn, ms).unref(),
      clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
    },
  };
}

function isReadyz(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const pathname = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  return pathname === "/readyz";
}

function listen(
  app: App,
  host: string,
  port: number,
  isDraining: () => boolean,
): Promise<ReturnType<typeof serve>> {
  return new Promise((resolve, reject) => {
    const listening = serve(
      {
        fetch: (request, env) =>
          isDraining() && isReadyz(request)
            ? errorOf("unavailable", { reason: "draining" })
            : app.fetch(request, { peer: env.incoming.socket.remoteAddress ?? "" }),
        hostname: host,
        port,
        serverOptions: SERVER_OPTIONS,
        overrideGlobalObjects: false,
      },
      () => resolve(listening),
    );
    listening.once("error", reject);
  });
}

export async function startServer(options: StartOptions): Promise<Running> {
  const deps = processDeps(options);
  const { config } = options;
  const failed = (stage: string, thrown: unknown): unknown => {
    deps.log.error("boot.failed", { stage, ...crashFields(thrown) });
    return thrown;
  };
  let app: App;
  try {
    app = await createApp(config, deps, options.overrides);
  } catch (thrown) {
    throw failed("create", thrown);
  }
  const host = config.server.host;
  let draining = false;
  let server: ReturnType<typeof serve>;
  try {
    server = await listen(app, host, options.port ?? config.server.port, () => draining);
  } catch (thrown) {
    throw failed("listen", thrown);
  }
  const port = (server.address() as AddressInfo).port;
  deps.log.info("boot.listening", { host, port });

  const drainable = app as App & { drain?: () => void };
  const shutdown = createShutdown({
    app: {
      drain: () => {
        draining = true;
        drainable.drain?.();
      },
      stop: () => app.stop(),
    },
    server,
    log: deps.log,
    timers: deps.timers,
    now: () => deps.clock.now(),
    exit: options.exit ?? ((code) => process.exit(code)),
    graceMs: SHUTDOWN_GRACE_MS,
    drainMs: options.drainMs ?? (config.production ? SHUTDOWN_DRAIN_MS : 0),
  });
  const onSignal = options.onSignal ?? ((signal, handler) => process.on(signal, handler));
  onSignal("SIGTERM", () => void shutdown("SIGTERM"));
  onSignal("SIGINT", () => void shutdown("SIGINT"));

  const onProcessError =
    options.onProcessError ??
    (options.onSignal === undefined
      ? (event: ProcessErrorEvent, handler: (thrown: unknown) => void) => {
          if (event === "unhandledRejection") process.on("unhandledRejection", handler);
          else process.on("uncaughtException", handler);
        }
      : undefined);
  const handleCrash = (stage: ProcessErrorEvent) => (thrown: unknown) => {
    deps.log.error("boot.failed", { stage, ...crashFields(thrown) });
    void shutdown(stage, true);
  };
  onProcessError?.("unhandledRejection", handleCrash("unhandledRejection"));
  onProcessError?.("uncaughtException", handleCrash("uncaughtException"));

  try {
    await app.start();
  } catch (thrown) {
    failed("start", thrown);
    await shutdown("start_failed", true);
    throw thrown;
  }
  return { app, port, shutdown };
}

function isEntry(): boolean {
  const script = process.argv[1];
  if (script === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(script)).href;
  } catch {
    return false;
  }
}

if (isEntry()) {
  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    // ConfigError names the variable and the reason, never the value.
    console.error(error instanceof ConfigError ? error.message : "configuration could not be read");
    process.exit(1);
  }
  startServer({ config }).catch(() => process.exit(1));
}
