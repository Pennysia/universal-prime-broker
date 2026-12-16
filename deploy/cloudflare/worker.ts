/**
 * Cloudflare Worker + Container Durable Object fronting Pennysia (Universal Prime Broker)
 * on `https://upb.pennysia.com`.
 *
 * Routes all traffic to one warm singleton `UpbContainer` instance (`standard-1`, 4 GiB RAM)
 * running both `@upb/server` (127.0.0.1:4020) and `@upb/web` (0.0.0.0:3000).
 * Every API secret is injected at container boot from Cloudflare Worker Secrets (never baked
 * into the image or git).
 */
import { DurableObject } from "cloudflare:workers";

interface ContainerTcpPort {
  fetch(request: Request | string): Promise<Response>;
}

interface RuntimeContainer {
  readonly running: boolean;
  start(options?: {
    readonly enableInternet?: boolean;
    readonly env?: Record<string, string>;
  }): void;
  monitor(): Promise<void>;
  destroy(error?: unknown): Promise<void>;
  getTcpPort(port: number): ContainerTcpPort;
}

interface ContainerState {
  readonly container?: RuntimeContainer;
  readonly storage: { setAlarm(scheduledTime: number): Promise<void> };
  waitUntil(promise: Promise<unknown>): void;
}

interface WorkerEnv {
  readonly UPB_CONTAINER: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(request: Request): Promise<Response> };
  };
  readonly [key: string]: unknown;
}

const APP_PORT = 3000;
const IDLE_SLEEP_MS = 30 * 60_000;
const STARTUP_ATTEMPTS = 60;
const STARTUP_STEP_MS = 500;

/** Collects every configured string env var / secret bound on the Worker for container startup. */
function collectContainerEnv(env: WorkerEnv): Record<string, string> {
  const out: Record<string, string> = {
    NODE_ENV: "production",
    API_HOST: "127.0.0.1",
    API_PORT: "4020",
    HOSTNAME: "0.0.0.0",
    PORT: String(APP_PORT),
    TRUSTED_PROXY_HOPS: "1",
    TRUSTED_PROXY_CIDRS: "0.0.0.0/0,::/0",
  };
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== "string" || value.trim() === "") continue;
    // Never forward host-local paths that do not exist inside the container.
    if (
      (key === "ORDER_STORE_PATH" || key === "RATE_LIMIT_STORE_PATH") &&
      !value.startsWith("/tmp/")
    ) {
      continue;
    }
    out[key] = value;
  }
  return out;
}

export class UpbContainer extends DurableObject<WorkerEnv> {
  private readyPromise: Promise<void> | null = null;
  private monitoring = false;

  private get container(): RuntimeContainer {
    const c = (this.ctx as unknown as ContainerState).container;
    if (!c) throw new Error("Cloudflare Container binding is missing on UpbContainer DO");
    return c;
  }

  private async ensureReady(): Promise<void> {
    const container = this.container;
    if (container.running && this.readyPromise === null) return;
    if (this.readyPromise !== null) return this.readyPromise;

    this.readyPromise = (async () => {
      if (!container.running) {
        container.start({
          enableInternet: true,
          env: collectContainerEnv(this.env),
        });
      }
      if (!this.monitoring) {
        this.monitoring = true;
        const done = container
          .monitor()
          .catch(() => undefined)
          .finally(() => {
            this.monitoring = false;
            this.readyPromise = null;
          });
        (this.ctx as unknown as ContainerState).waitUntil(done);
      }

      const port = container.getTcpPort(APP_PORT);
      for (let i = 0; i < STARTUP_ATTEMPTS; i += 1) {
        try {
          const probe = await port.fetch("http://container/api/v1/meta");
          if (probe.status < 500) return;
        } catch {
          // Container still booting API + Next.js.
        }
        await new Promise<void>((resolve) => setTimeout(resolve, STARTUP_STEP_MS));
      }
      throw new Error("Pennysia container did not become ready on port 3000 within 30s");
    })().finally(() => {
      this.readyPromise = null;
    });

    return this.readyPromise;
  }

  override async fetch(request: Request): Promise<Response> {
    await (this.ctx as unknown as ContainerState).storage.setAlarm(Date.now() + IDLE_SLEEP_MS);
    await this.ensureReady();

    const headers = new Headers(request.headers);
    const cfIp = request.headers.get("cf-connecting-ip");
    if (cfIp && !headers.has("x-forwarded-for")) headers.set("x-forwarded-for", cfIp);
    if (!headers.has("x-forwarded-proto")) headers.set("x-forwarded-proto", "https");

    const incoming = new URL(request.url);
    headers.set("x-forwarded-host", incoming.host);
    incoming.protocol = "http:";

    const forwarded = new Request(incoming.toString(), {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? null : request.body,
      redirect: "manual",
    });
    return this.container.getTcpPort(APP_PORT).fetch(forwarded);
  }

  override async alarm(): Promise<void> {
    const c = (this.ctx as unknown as ContainerState).container;
    if (c?.running) {
      await c.destroy().catch(() => undefined);
    }
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const stub = env.UPB_CONTAINER.get(env.UPB_CONTAINER.idFromName("primary"));
    return stub.fetch(request);
  },
};
