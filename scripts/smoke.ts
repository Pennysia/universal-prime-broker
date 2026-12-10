/**
 * The README path, end to end, on default configuration:
 *
 *   pnpm smoke
 *
 * 1. Starts the API in this process with every variable at its default (keyless, public RPC)
 *    on a free port, and waits for /readyz.
 * 2. Builds the web for production pointed at that API (Next bakes the /api/* rewrite target
 *    into the build, so the build must know the port), then starts it on a free port.
 * 3. Through the web's rewrite, the way a browser does: meta, tokens and one SOL → USDC quote,
 *    each parsed by the shared contract schemas.
 * 4. The Trade and Report HTML: a CSP header with a nonce, no 'unsafe-inline' or 'unsafe-eval'
 *    in script-src, and that nonce on every <script>.
 * 5. No constructed example payload (its sentinel string) in any built JS file.
 *
 * Read-only: it quotes, it never builds an order or signs. The quote may hold no offer when the
 * public providers rate-limit the runner; the book must still parse, with a typed outcome per
 * provider. Exit 0 when every check passes, 1 otherwise. `--skip-build` reuses the existing
 * build: it reads the API origin that build forwards /api/* to and starts the API on that port.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../apps/server/src/main";
import { parseConfig } from "../packages/config/src/parse";
import { createApiClient } from "../packages/core/src/contract/client";
import { raw } from "../packages/core/src/model/amount";
import { REVIEWED_TOKENS } from "../packages/core/src/tokens/reviewed";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WEB = join(ROOT, "apps/web");
const NEXT_BIN = join(WEB, "node_modules/next/dist/bin/next");
/** The string every constructed example payload embeds (packages/core/src/contract/examples). */
const SENTINEL = "CONSTRUCTED-EXAMPLE";
const PAGES = ["/", "/report"] as const;
const READY_TIMEOUT_MS = 30_000;
const BUILD_TIMEOUT_MS = 300_000;
const ROUTES_MANIFEST = join(WEB, ".next/routes-manifest.json");
const API_REWRITE_SOURCE = "/api/:path*";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

const out = (line: string) => process.stdout.write(`${line}\n`);
const failures: string[] = [];
function check(ok: boolean, name: string, detail = ""): void {
  out(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : `: ${detail}`}`);
  if (!ok) failures.push(name);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => (port > 0 ? resolve(port) : reject(new Error("no free port"))));
    });
  });
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function poll(url: string, timeoutMs: number): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return response;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.name : "error";
    }
    await wait(250);
  }
  throw new Error(`${url} not ready after ${timeoutMs} ms (${last})`);
}

/**
 * Next runs in a minimal environment we set ourselves: only the build's API origin, so nothing
 * from the caller's shell (keys included) can reach the web process.
 */
function webEnv(apiOrigin: string): Record<string, string> {
  return { API_ORIGIN: apiOrigin, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" };
}

function runNext(args: string[], apiOrigin: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [NEXT_BIN, ...args], {
      cwd: WEB,
      env: webEnv(apiOrigin),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stdout.on("data", (chunk: Buffer) => (log += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.once("error", reject);
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`next ${args[0]} exited ${code}\n${log.slice(-4000)}`));
    });
  });
}

function startNext(port: number, apiOrigin: string) {
  const child = spawn(process.execPath, [NEXT_BIN, "start", "--port", String(port)], {
    cwd: WEB,
    env: webEnv(apiOrigin),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
  return { child, log: () => log };
}

function jsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...jsFiles(path));
    else if (name.endsWith(".js")) found.push(path);
  }
  return found;
}

function checkPage(path: string, response: Response, html: string): void {
  check(response.status === 200, `GET ${path}`, `HTTP ${response.status}`);
  const csp = response.headers.get("content-security-policy") ?? "";
  const scriptSrc = /(?:^|;)\s*script-src([^;]*)/.exec(csp)?.[1] ?? "";
  const nonce = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(scriptSrc)?.[1] ?? null;
  check(nonce !== null, `${path} CSP script-src carries a nonce`);
  check(
    !scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes("'unsafe-eval'"),
    `${path} CSP script-src has no unsafe-inline or unsafe-eval`,
  );
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  const unsigned = scripts.filter((tag) => nonce === null || !tag.includes(`nonce="${nonce}"`));
  check(
    scripts.length > 0 && unsigned.length === 0,
    `${path} every <script> carries the nonce`,
    `${scripts.length - unsigned.length}/${scripts.length}`,
  );
}

async function smoke(apiOrigin: string, webOrigin: string): Promise<void> {
  const api = createApiClient((input, init) => fetch(input, init), webOrigin);

  const meta = await api.meta();
  check(true, "GET /api/v1/meta through the web", `plan ${meta.plan.label}`);
  const tokens = await api.tokens();
  check(tokens.tokens.length > 0, "GET /api/v1/tokens", `${tokens.tokens.length} tokens`);

  const sol = REVIEWED_TOKENS.find((t) => t.symbol === "SOL");
  const usdc = REVIEWED_TOKENS.find((t) => t.symbol === "USDC");
  if (sol === undefined || usdc === undefined) throw new Error("SOL or USDC not reviewed");
  const book = await api.quote({
    sell: sol.mint,
    buy: usdc.mint,
    amount: raw(10n ** BigInt(sol.decimals)),
    slippageBps: 50,
    taker: null,
  });
  const outcomes = book.outcomes.map((o) => `${o.provider} ${o.status}`).join(", ");
  check(book.outcomes.length > 0, "GET /api/v1/quote 1 SOL → USDC", outcomes);
  out(`     ${book.offers.length} offer(s), ranked by ${book.rankedBy}`);

  for (const path of PAGES) {
    const response = await fetch(`${webOrigin}${path}`);
    checkPage(path, response, await response.text());
  }

  const health = await fetch(`${apiOrigin}/healthz`);
  check(health.status === 200, "GET /healthz", `HTTP ${health.status}`);

  const built = [...jsFiles(join(WEB, ".next/static")), ...jsFiles(join(WEB, ".next/server"))];
  const tainted = built.filter((file) => readFileSync(file, "utf8").includes(SENTINEL));
  check(
    built.length > 0 && tainted.length === 0,
    "no constructed example in the built JS",
    tainted.length === 0 ? `${built.length} files` : tainted.join(", "),
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * The local API port a production build forwards /api/* to. Next fixes the rewrite target in
 * `.next/routes-manifest.json` at build time, so a reused build only works with an API on that
 * port. Null when the manifest has no such rewrite, or it points anywhere but a local http port.
 */
export function bakedApiPort(manifest: unknown): number | null {
  if (!isRecord(manifest) || !isRecord(manifest["rewrites"])) return null;
  const groups = Object.values(manifest["rewrites"]).filter(Array.isArray).flat();
  const rewrite = groups.find((route) => isRecord(route) && route["source"] === API_REWRITE_SOURCE);
  const destination = isRecord(rewrite) ? rewrite["destination"] : undefined;
  if (typeof destination !== "string" || !URL.canParse(destination)) return null;
  const url = new URL(destination);
  if (url.protocol !== "http:" || !LOCAL_HOSTS.has(url.hostname) || url.port === "") return null;
  return Number.parseInt(url.port, 10);
}

/** The port the API must listen on: a free one for a fresh build, the baked one for a reuse. */
async function apiPort(skipBuild: boolean): Promise<number> {
  if (!skipBuild) return freePort();
  if (!existsSync(ROUTES_MANIFEST)) {
    throw new Error("--skip-build: no production build in apps/web/.next; run pnpm smoke");
  }
  const port = bakedApiPort(JSON.parse(readFileSync(ROUTES_MANIFEST, "utf8")));
  if (port === null) {
    throw new Error("--skip-build: the build does not forward /api/* to a local port; rebuild");
  }
  return port;
}

async function main(): Promise<number> {
  const skipBuild = process.argv.includes("--skip-build");
  const serverLog: string[] = [];
  const running = await startServer({
    config: parseConfig({}),
    port: await apiPort(skipBuild),
    onSignal: () => {},
    exit: () => {},
    write: (line) => serverLog.push(line),
  });
  const apiOrigin = `http://127.0.0.1:${running.port}`;
  let web: ReturnType<typeof startNext> | null = null;
  try {
    const ready = await poll(`${apiOrigin}/readyz`, READY_TIMEOUT_MS);
    check(true, "API /readyz", `${apiOrigin}, ${JSON.stringify(await ready.json())}`);

    if (!skipBuild) {
      out(`.... next build (API_ORIGIN=${apiOrigin})`);
      await runNext(["build"], apiOrigin, BUILD_TIMEOUT_MS);
      check(true, "next build");
      out(`     apps/web/.next now forwards /api/* to ${apiOrigin}; run pnpm build before a start`);
    }
    const webPort = await freePort();
    const webOrigin = `http://127.0.0.1:${webPort}`;
    web = startNext(webPort, apiOrigin);
    await poll(`${webOrigin}/`, READY_TIMEOUT_MS);
    check(true, "next start", webOrigin);

    await smoke(apiOrigin, webOrigin);
  } catch (error) {
    check(false, "smoke run", error instanceof Error ? error.message : String(error));
    if (web !== null) out(web.log().slice(-4000));
    out(serverLog.slice(-40).join("\n"));
  } finally {
    web?.child.kill("SIGTERM");
    await running.shutdown("smoke");
  }
  out(failures.length === 0 ? "smoke passed" : `smoke FAILED: ${failures.join("; ")}`);
  return failures.length === 0 ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && resolve(invoked) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      out(`smoke FAILED: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    },
  );
}
