/**
 * End-to-end smoke on default config (`pnpm smoke`): starts API in-process, builds/starts web
 * (or reuses `--skip-build`), checks meta/tokens/quote (200 or 422 no_offers with typed provider
 * outcomes), security/validation gates, page CSP nonces, and zero example sentinel in built JS.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../apps/server/src/main";
import { parseConfig } from "../packages/config/src/parse";
import { createApiClient } from "../packages/core/src/contract/client";
import { decode, parseWire } from "../packages/core/src/contract/codec";
import { ErrorBodySchema } from "../packages/core/src/contract/errors";
import { ProviderOutcomeSchema } from "../packages/core/src/contract/quote";
import { raw } from "../packages/core/src/model/amount";
import { ApiError, type ErrorCode } from "../packages/core/src/model/errors";
import type { QuoteBook } from "../packages/core/src/model/offer";
import type { FetchFn, TimerHandle, Timers } from "../packages/core/src/model/runtime";
import { REVIEWED_TOKENS } from "../packages/core/src/tokens/reviewed";

const WEB = join(fileURLToPath(new URL("..", import.meta.url)), "apps/web");
const NEXT_BIN = join(WEB, "node_modules/next/dist/bin/next");
const ROUTES_MANIFEST = join(WEB, ".next/routes-manifest.json");
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

const out = (line: string) => process.stdout.write(`${line}\n`);
const failures: string[] = [];
const check = (ok: boolean, name: string, detail = "") => {
  out(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : `: ${detail}`}`);
  if (!ok) failures.push(name);
};

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject).listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      probe.close(() => (port > 0 ? resolve(port) : reject(new Error("no free port"))));
    });
  });
}

async function poll(url: string, timeoutMs: number): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return res;
      last = `HTTP ${res.status}`;
    } catch (error) {
      last = error instanceof Error ? error.name : "error";
    }
    await new Promise<void>((r) => setTimeout(r, 250));
  }
  throw new Error(`${url} not ready after ${timeoutMs} ms (${last})`);
}

function spawnNext(args: string[], apiOrigin: string) {
  const child = spawn(process.execPath, [NEXT_BIN, ...args], {
    cwd: WEB,
    env: { API_ORIGIN: apiOrigin, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  const append = (chunk: Buffer) => (log += chunk.toString());
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  return { child, log: () => log };
}

function runNext(args: string[], apiOrigin: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawnNext(args, apiOrigin);
    const timer = setTimeout(() => proc.child.kill("SIGKILL"), timeoutMs);
    proc.child.once("error", reject).once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`next ${args[0]} exited ${code}\n${proc.log().slice(-4000)}`));
    });
  });
}

export interface StoppableChild {
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  kill(signal?: NodeJS.Signals | number): boolean;
  once(event: "exit", listener: () => void): unknown;
  off(event: "exit", listener: () => void): unknown;
}

/** Sends SIGTERM and awaits child exit, escalating to SIGKILL after graceMs. */
export function stopChild(
  child: StoppableChild,
  graceMs = 5_000,
  timers?: Pick<Timers, "setTimeout" | "clearTimeout">,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    let timer: TimerHandle | null = null;
    const done = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) (timers?.clearTimeout ?? clearTimeout)(timer as NodeJS.Timeout);
      child.off("exit", done);
      resolve();
    };
    const send = (sig: NodeJS.Signals) => {
      try {
        return child.kill(sig);
      } catch {
        return false;
      }
    };
    child.once("exit", done);
    if (!send("SIGTERM")) return done();
    if (!settled) {
      timer = (timers?.setTimeout ?? setTimeout)(() => !send("SIGKILL") && done(), graceMs);
    }
  });
}

export type QuoteProbe = { ok: boolean; detail: string; note?: string };

/** Accepts either a parsed QuoteBook (200) or 422 no_offers with typed provider outcomes. */
export async function probeQuote(load: () => Promise<QuoteBook>): Promise<QuoteProbe> {
  try {
    const book = await load();
    const detail = book.outcomes.map((o) => `${o.provider} ${o.status}`).join(", ");
    return {
      ok: book.outcomes.length > 0,
      detail,
      note: `${book.offers.length} offer(s), ranked by ${book.rankedBy}`,
    };
  } catch (thrown) {
    if (!(thrown instanceof ApiError) || thrown.code !== "no_offers") throw thrown;
    const rows = Object.entries(thrown.detail ?? {});
    const valid = (p: string, s: unknown) =>
      parseWire(ProviderOutcomeSchema, { provider: p, status: s, ms: null }).ok;
    const ok = rows.length > 0 && rows.every(([p, s]) => valid(p, s));
    const list = rows.map(([p, s]) => `${p} ${String(s)}`).join(", ");
    return { ok, detail: rows.length > 0 ? `422 no_offers (${list})` : "422 no_offers (empty)" };
  }
}

export type GateCheck = { name: string; ok: boolean; detail: string };

/** Fail-closed security and validation gates (read-only: never hits chain or providers). */
export async function probeSecurityGates(f: FetchFn, a: string, w: string): Promise<GateCheck[]> {
  const post = (h?: Record<string, string>): RequestInit => ({
    method: "POST",
    headers: { "content-type": "application/json", ...h },
    body: "{}",
  });
  const xSite = post({ "sec-fetch-site": "cross-site" });
  const specs: readonly [string, string, RequestInit, number, ErrorCode][] = [
    ["GET /internal/status (no token)", `${a}/internal/status`, {}, 503, "unavailable"],
    ["POST /api/v1/orders cross-site", `${w}/api/v1/orders`, xSite, 403, "cross_site"],
    ["POST /api/v1/orders invalid body", `${w}/api/v1/orders`, post(), 400, "bad_request"],
    ["POST /api/v1/reports invalid body", `${w}/api/v1/reports`, post(), 400, "bad_request"],
  ];
  return Promise.all(
    specs.map(async ([name, url, init, status, code]) => {
      const res = await f(url, init);
      const parsed = decode(ErrorBodySchema, await res.text());
      const actual = parsed.ok ? parsed.value.error.code : "unparsed";
      return {
        name,
        ok: res.status === status && actual === code,
        detail: `HTTP ${res.status} (${actual})`,
      };
    }),
  );
}

function jsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? jsFiles(p) : name.endsWith(".js") ? [p] : [];
  });
}

function checkPage(path: string, res: Response, html: string): void {
  check(res.status === 200, `GET ${path}`, `HTTP ${res.status}`);
  const csp = res.headers.get("content-security-policy") ?? "";
  const src = /(?:^|;)\s*script-src([^;]*)/.exec(csp)?.[1] ?? "";
  const nonce = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(src)?.[1] ?? null;
  check(nonce !== null, `${path} CSP script-src carries a nonce`);
  const strict = !src.includes("'unsafe-inline'") && !src.includes("'unsafe-eval'");
  check(strict, `${path} CSP script-src has no unsafe-inline or unsafe-eval`);
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  const bad = scripts.filter((tag) => nonce === null || !tag.includes(`nonce="${nonce}"`));
  const signed = `${scripts.length - bad.length}/${scripts.length}`;
  check(scripts.length > 0 && bad.length === 0, `${path} every <script> carries the nonce`, signed);
}

async function smoke(apiOrigin: string, webOrigin: string): Promise<void> {
  const fetchFn: FetchFn = (input, init) => fetch(input, init);
  const api = createApiClient(fetchFn, webOrigin);
  const meta = await api.meta();
  check(true, "GET /api/v1/meta through the web", `plan ${meta.plan.label}`);
  const tokens = await api.tokens();
  check(tokens.tokens.length > 0, "GET /api/v1/tokens", `${tokens.tokens.length} tokens`);
  const sol = REVIEWED_TOKENS.find((t) => t.symbol === "SOL");
  const usdc = REVIEWED_TOKENS.find((t) => t.symbol === "USDC");
  if (!sol || !usdc) throw new Error("SOL or USDC not reviewed");
  const amount = raw(10n ** BigInt(sol.decimals));
  const q = await probeQuote(() =>
    api.quote({ sell: sol.mint, buy: usdc.mint, amount, slippageBps: 50, taker: null }),
  );
  check(q.ok, "GET /api/v1/quote 1 SOL → USDC", q.detail);
  if (q.note !== undefined) out(`     ${q.note}`);
  for (const g of await probeSecurityGates(fetchFn, apiOrigin, webOrigin))
    check(g.ok, g.name, g.detail);
  for (const path of ["/", "/report"] as const) {
    const res = await fetch(`${webOrigin}${path}`);
    checkPage(path, res, await res.text());
  }
  check((await fetch(`${apiOrigin}/healthz`)).status === 200, "GET /healthz");
  const built = [...jsFiles(join(WEB, ".next/static")), ...jsFiles(join(WEB, ".next/server"))];
  const bad = built.filter((f) => readFileSync(f, "utf8").includes("CONSTRUCTED-EXAMPLE"));
  const info = bad.length === 0 ? `${built.length} files` : bad.join(", ");
  check(built.length > 0 && bad.length === 0, "no constructed example in the built JS", info);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Local API port a production build forwards /api/* to (from `.next/routes-manifest.json`). */
export function bakedApiPort(manifest: unknown): number | null {
  if (!isRecord(manifest) || !isRecord(manifest["rewrites"])) return null;
  const groups = Object.values(manifest["rewrites"]).filter(Array.isArray).flat();
  const rewrite = groups.find((r) => isRecord(r) && r["source"] === "/api/:path*");
  const dest = isRecord(rewrite) ? rewrite["destination"] : undefined;
  if (typeof dest !== "string" || !URL.canParse(dest)) return null;
  const url = new URL(dest);
  if (url.protocol !== "http:" || !LOCAL_HOSTS.has(url.hostname) || url.port === "") return null;
  return Number.parseInt(url.port, 10);
}

async function apiPort(skipBuild: boolean): Promise<number> {
  if (!skipBuild) return freePort();
  if (!existsSync(ROUTES_MANIFEST))
    throw new Error("--skip-build: no apps/web/.next; run pnpm smoke");
  const port = bakedApiPort(JSON.parse(readFileSync(ROUTES_MANIFEST, "utf8")));
  if (port === null) throw new Error("--skip-build: build has no local /api/* rewrite; rebuild");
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
  let web: ReturnType<typeof spawnNext> | null = null;
  try {
    const ready = await poll(`${apiOrigin}/readyz`, 30_000);
    check(true, "API /readyz", `${apiOrigin}, ${JSON.stringify(await ready.json())}`);
    if (!skipBuild) {
      out(`.... next build (API_ORIGIN=${apiOrigin})`);
      await runNext(["build"], apiOrigin, 300_000);
      check(true, "next build");
      out(`     apps/web/.next now forwards /api/* to ${apiOrigin}; run pnpm build before a start`);
    }
    const webPort = await freePort();
    const webOrigin = `http://127.0.0.1:${webPort}`;
    web = spawnNext(["start", "--port", String(webPort)], apiOrigin);
    await poll(`${webOrigin}/`, 30_000);
    check(true, "next start", webOrigin);
    await smoke(apiOrigin, webOrigin);
  } catch (error) {
    check(false, "smoke run", error instanceof Error ? error.message : String(error));
    if (web !== null) out(web.log().slice(-4000));
    out(serverLog.slice(-40).join("\n"));
  } finally {
    await (web !== null ? stopChild(web.child) : Promise.resolve()).finally(() =>
      running.shutdown("smoke"),
    );
  }
  out(failures.length === 0 ? "smoke passed" : `smoke FAILED: ${failures.join("; ")}`);
  return failures.length === 0 ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && resolve(invoked) === fileURLToPath(import.meta.url)) {
  main().then(process.exit, (e: unknown) => {
    out(`smoke FAILED: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
